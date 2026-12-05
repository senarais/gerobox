// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {DeviceRegistry} from "../src/DeviceRegistry.sol";
import {CampaignEscrow} from "../src/CampaignEscrow.sol";

contract DeployScript is Script {
    function run() external {
        uint256 deployerPrivateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address adminAddress = vm.envAddress("ADMIN_ADDRESS");
        address aggregatorAddress = vm.envAddress("AGGREGATOR_ADDRESS");
        uint64 challengeWindow = uint64(vm.envOr("CHALLENGE_WINDOW", uint256(30)));
        uint64 settleGracePeriod = uint64(vm.envOr("SETTLE_GRACE_PERIOD", uint256(60)));

        vm.startBroadcast(deployerPrivateKey);

        MockUSDC usdc = new MockUSDC();
        DeviceRegistry registry = new DeviceRegistry(adminAddress);
        CampaignEscrow escrow = new CampaignEscrow(
            address(usdc),
            address(registry),
            adminAddress,
            aggregatorAddress,
            challengeWindow,
            settleGracePeriod
        );

        vm.stopBroadcast();

        string memory paramsKey = "params";
        vm.serializeUint(paramsKey, "challengeWindowSec", challengeWindow);
        vm.serializeUint(paramsKey, "settleGracePeriodSec", settleGracePeriod);
        vm.serializeUint(paramsKey, "hostBps", escrow.HOST_BPS());
        string memory paramsJson = vm.serializeUint(paramsKey, "feeBps", escrow.FEE_BPS());

        string memory contractsKey = "contracts";
        vm.serializeAddress(contractsKey, "MockUSDC", address(usdc));
        vm.serializeAddress(contractsKey, "DeviceRegistry", address(registry));
        string memory contractsJson = vm.serializeAddress(
            contractsKey,
            "CampaignEscrow",
            address(escrow)
        );

        string memory rolesKey = "roles";
        vm.serializeAddress(rolesKey, "admin", adminAddress);
        string memory rolesJson = vm.serializeAddress(rolesKey, "aggregator", aggregatorAddress);

        string memory network = block.chainid == 84532 ? "base-sepolia" : "local";
        string memory rootKey = "root";
        vm.serializeUint(rootKey, "chainId", block.chainid);
        vm.serializeString(rootKey, "network", network);
        vm.serializeString(rootKey, "deployedAt", vm.envOr("DEPLOYED_AT", vm.toString(block.timestamp)));
        vm.serializeString(rootKey, "params", paramsJson);
        vm.serializeString(rootKey, "contracts", contractsJson);
        string memory finalJson = vm.serializeString(rootKey, "roles", rolesJson);

        vm.writeJson(finalJson, "./deployments.json");
    }
}
