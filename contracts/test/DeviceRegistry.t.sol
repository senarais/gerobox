// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {DeviceRegistry} from "../src/DeviceRegistry.sol";

contract DeviceRegistryTest is Test {
    DeviceRegistry internal registry;

    address internal admin = makeAddr("admin");
    address internal host = makeAddr("host");
    address internal otherHost = makeAddr("otherHost");
    address internal stranger = makeAddr("stranger");

    uint256 internal devicePk = 0xA11CE57B;
    address internal device;

    function setUp() public {
        vm.chainId(84532); // Base Sepolia (Eip712Signer.DEFAULT_CHAIN_ID)
        registry = new DeviceRegistry(admin);
        device = vm.addr(devicePk);
    }

    /// @dev Mirrors Eip712Signer.kt::hashPairingMessage() byte-for-byte:
    ///      packed = address(20) || uint256(32) || address(20) -> 72 bytes
    ///      digest = keccak256("\x19Ethereum Signed Message:\n32" || keccak256(packed))
    function _signPairing(
        uint256 pk,
        address hostAddr,
        uint256 chainId,
        address registryAddr
    ) internal pure returns (bytes memory sig, bytes32 digest) {
        bytes memory packed = abi.encodePacked(hostAddr, chainId, registryAddr);
        assertEq(packed.length, 72);
        bytes32 innerHash = keccak256(packed);
        digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", innerHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        sig = abi.encodePacked(r, s, v);
    }

    function test_RegisterDevice_MatchesAndroidEip191() public {
        (bytes memory sig,) = _signPairing(devicePk, host, 84532, address(registry));

        vm.warp(1_710_000_000);
        vm.expectEmit(true, true, false, true);
        emit DeviceRegistry.DeviceRegistered(device, host, 1_710_000_000);

        vm.prank(host);
        registry.registerDevice(device, sig);

        assertEq(registry.hostOf(device), host);
        assertTrue(registry.isDeviceActive(device));

        (address storedHost, bool active, uint64 registeredAt) = registry.devices(device);
        assertEq(storedHost, host);
        assertTrue(active);
        assertEq(registeredAt, 1_710_000_000);
    }

    function test_RevertWhen_RegisterAlreadyRegistered() public {
        (bytes memory sig1,) = _signPairing(devicePk, host, 84532, address(registry));
        vm.prank(host);
        registry.registerDevice(device, sig1);

        (bytes memory sig2,) = _signPairing(devicePk, otherHost, 84532, address(registry));
        vm.prank(otherHost);
        vm.expectRevert(abi.encodeWithSelector(DeviceRegistry.DeviceAlreadyRegistered.selector, device));
        registry.registerDevice(device, sig2);
    }

    function test_RevertWhen_RegisterWrongHostOrChainId() public {
        // 1. Signature created for `host`, front-run/submitted by `otherHost`
        (bytes memory sigForHost,) = _signPairing(devicePk, host, 84532, address(registry));
        vm.prank(otherHost);
        vm.expectRevert(); // InvalidSignature(device, recovered != device)
        registry.registerDevice(device, sigForHost);

        // 2. Signature created for wrong chainId (e.g., Ethereum mainnet 1 instead of 84532)
        (bytes memory sigWrongChain,) = _signPairing(devicePk, host, 1, address(registry));
        vm.prank(host);
        vm.expectRevert();
        registry.registerDevice(device, sigWrongChain);

        // 3. Signature created for wrong registry address
        (bytes memory sigWrongRegistry,) = _signPairing(devicePk, host, 84532, address(0xBEEF));
        vm.prank(host);
        vm.expectRevert();
        registry.registerDevice(device, sigWrongRegistry);

        // 4. Zero device address
        vm.prank(host);
        vm.expectRevert(DeviceRegistry.ZeroAddress.selector);
        registry.registerDevice(address(0), sigForHost);
    }

    function test_SetActive_HostAndAdminOnly() public {
        // Unregistered device reverts
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(DeviceRegistry.DeviceNotRegistered.selector, device));
        registry.setActive(device, false);

        (bytes memory sig,) = _signPairing(devicePk, host, 84532, address(registry));
        vm.prank(host);
        registry.registerDevice(device, sig);

        // Stranger reverts
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(DeviceRegistry.UnauthorizedCaller.selector, stranger));
        registry.setActive(device, false);

        // Host can deactivate
        vm.expectEmit(true, false, false, true);
        emit DeviceRegistry.DeviceStatusUpdated(device, false);
        vm.prank(host);
        registry.setActive(device, false);
        assertFalse(registry.isDeviceActive(device));

        // Admin can reactivate
        vm.expectEmit(true, false, false, true);
        emit DeviceRegistry.DeviceStatusUpdated(device, true);
        vm.prank(admin);
        registry.setActive(device, true);
        assertTrue(registry.isDeviceActive(device));
    }

    function test_RevertWhen_ConstructorZeroAdmin() public {
        vm.expectRevert(DeviceRegistry.ZeroAddress.selector);
        new DeviceRegistry(address(0));
    }

    function test_RevertWhen_MalformedOrHighSSignature() public {
        // Malformed length (64 bytes instead of 65)
        bytes memory shortSig = new bytes(64);
        vm.prank(host);
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 64));
        registry.registerDevice(device, shortSig);

        // High-s malleable signature: s' = secp256k1n - s, flipped v
        (, bytes32 digest) = _signPairing(devicePk, host, 84532, address(registry));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(devicePk, digest);
        uint256 secp256k1N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 highS = bytes32(secp256k1N - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        bytes memory malleableSig = abi.encodePacked(r, highS, flippedV);

        vm.prank(host);
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureS.selector, highS));
        registry.registerDevice(device, malleableSig);
    }
}
