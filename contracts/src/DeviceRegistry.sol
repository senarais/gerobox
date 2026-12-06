// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

contract DeviceRegistry is AccessControl {
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
    /// @dev Backend relayer: users never hold keys, so the operator submits every tx on their behalf.
    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");

    struct Device {
        address host;
        bool active;
        uint64 registeredAt;
    }

    mapping(address => Device) public devices;

    event DeviceRegistered(address indexed device, address indexed host, uint64 registeredAt);
    event DeviceStatusUpdated(address indexed device, bool active);

    error ZeroAddress();
    error DeviceAlreadyRegistered(address device);
    error DeviceNotRegistered(address device);
    error InvalidSignature(address expectedDevice, address recoveredSigner);
    error UnauthorizedCaller(address caller);

    constructor(address admin, address operator) {
        if (admin == address(0) || operator == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ADMIN_ROLE, admin);
        _grantRole(OPERATOR_ROLE, operator);
    }

    /// @param host Off-chain account id (address-shaped, keyless) the STB signed for.
    function registerDevice(address device, address host, bytes calldata sig) external onlyRole(OPERATOR_ROLE) {
        if (device == address(0) || host == address(0)) revert ZeroAddress();
        if (devices[device].host != address(0)) revert DeviceAlreadyRegistered(device);

        // 72 bytes: address(20) || uint256(32) || address(20) — matches Eip712Signer.kt hashPairingMessage()
        bytes32 innerHash = keccak256(abi.encodePacked(host, block.chainid, address(this)));
        bytes32 ethSignedHash = MessageHashUtils.toEthSignedMessageHash(innerHash);

        address recovered = ECDSA.recover(ethSignedHash, sig);
        if (recovered != device) revert InvalidSignature(device, recovered);

        uint64 nowTs = uint64(block.timestamp);
        devices[device] = Device({host: host, active: true, registeredAt: nowTs});

        emit DeviceRegistered(device, host, nowTs);
    }

    function setActive(address device, bool active) external {
        Device storage d = devices[device];
        if (d.host == address(0)) revert DeviceNotRegistered(device);
        if (!hasRole(OPERATOR_ROLE, msg.sender) && !hasRole(ADMIN_ROLE, msg.sender)) {
            revert UnauthorizedCaller(msg.sender);
        }

        d.active = active;
        emit DeviceStatusUpdated(device, active);
    }

    function hostOf(address device) external view returns (address) {
        return devices[device].host;
    }

    function isDeviceActive(address device) external view returns (bool) {
        Device storage d = devices[device];
        return d.host != address(0) && d.active;
    }
}
