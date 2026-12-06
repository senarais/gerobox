// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {DeviceRegistry} from "../src/DeviceRegistry.sol";

contract DeviceRegistryTest is Test {
    DeviceRegistry internal registry;

    address internal admin = makeAddr("admin");
    address internal operator = makeAddr("operator");
    address internal host = makeAddr("host"); // keyless account id
    address internal otherHost = makeAddr("otherHost");
    address internal stranger = makeAddr("stranger");

    uint256 internal devicePk = 0xA11CE57B;
    address internal device;

    function setUp() public {
        vm.chainId(84532);
        registry = new DeviceRegistry(admin, operator);
        device = vm.addr(devicePk);
    }

    /// @dev Mirrors Eip712Signer.kt::hashPairingMessage(): keccak(host(20) || chainId(32) || registry(20)), EIP-191.
    function _signPairing(uint256 pk, address hostAddr, uint256 chainId, address registryAddr)
        internal
        pure
        returns (bytes memory sig, bytes32 digest)
    {
        bytes memory packed = abi.encodePacked(hostAddr, chainId, registryAddr);
        assertEq(packed.length, 72);
        digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", keccak256(packed)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        sig = abi.encodePacked(r, s, v);
    }

    function _register(address h) internal {
        (bytes memory sig,) = _signPairing(devicePk, h, 84532, address(registry));
        vm.prank(operator);
        registry.registerDevice(device, h, sig);
    }

    function test_RegisterDevice_ByOperatorForKeylessHost() public {
        vm.warp(1_710_000_000);
        vm.expectEmit(true, true, false, true);
        emit DeviceRegistry.DeviceRegistered(device, host, 1_710_000_000);
        _register(host);

        assertEq(registry.hostOf(device), host);
        assertTrue(registry.isDeviceActive(device));
    }

    function test_RevertWhen_NotOperator() public {
        (bytes memory sig,) = _signPairing(devicePk, host, 84532, address(registry));
        bytes32 role = registry.OPERATOR_ROLE();
        vm.prank(host);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, host, role));
        registry.registerDevice(device, host, sig);
    }

    function test_RevertWhen_RegisterAlreadyRegistered() public {
        _register(host);
        (bytes memory sig2,) = _signPairing(devicePk, otherHost, 84532, address(registry));
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(DeviceRegistry.DeviceAlreadyRegistered.selector, device));
        registry.registerDevice(device, otherHost, sig2);
    }

    function test_RevertWhen_SignatureForOtherHostChainOrRegistry() public {
        (bytes memory sigForHost,) = _signPairing(devicePk, host, 84532, address(registry));
        vm.startPrank(operator);
        vm.expectRevert(); // operator cannot reassign STB to a different host
        registry.registerDevice(device, otherHost, sigForHost);

        (bytes memory sigWrongChain,) = _signPairing(devicePk, host, 1, address(registry));
        vm.expectRevert();
        registry.registerDevice(device, host, sigWrongChain);

        (bytes memory sigWrongRegistry,) = _signPairing(devicePk, host, 84532, address(0xBEEF));
        vm.expectRevert();
        registry.registerDevice(device, host, sigWrongRegistry);

        vm.expectRevert(DeviceRegistry.ZeroAddress.selector);
        registry.registerDevice(address(0), host, sigForHost);
        vm.expectRevert(DeviceRegistry.ZeroAddress.selector);
        registry.registerDevice(device, address(0), sigForHost);
        vm.stopPrank();
    }

    function test_SetActive_OperatorAndAdminOnly() public {
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(DeviceRegistry.DeviceNotRegistered.selector, device));
        registry.setActive(device, false);

        _register(host);

        vm.prank(host);
        vm.expectRevert(abi.encodeWithSelector(DeviceRegistry.UnauthorizedCaller.selector, host));
        registry.setActive(device, false);

        vm.prank(operator);
        registry.setActive(device, false);
        assertFalse(registry.isDeviceActive(device));

        vm.prank(admin);
        registry.setActive(device, true);
        assertTrue(registry.isDeviceActive(device));
    }

    function test_RevertWhen_ConstructorZero() public {
        vm.expectRevert(DeviceRegistry.ZeroAddress.selector);
        new DeviceRegistry(address(0), operator);
        vm.expectRevert(DeviceRegistry.ZeroAddress.selector);
        new DeviceRegistry(admin, address(0));
    }

    function test_RevertWhen_MalformedOrHighSSignature() public {
        vm.startPrank(operator);
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 64));
        registry.registerDevice(device, host, new bytes(64));

        (, bytes32 digest) = _signPairing(devicePk, host, 84532, address(registry));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(devicePk, digest);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 highS = bytes32(n - uint256(s));
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureS.selector, highS));
        registry.registerDevice(device, host, abi.encodePacked(r, highS, v == 27 ? uint8(28) : uint8(27)));
        vm.stopPrank();
    }
}
