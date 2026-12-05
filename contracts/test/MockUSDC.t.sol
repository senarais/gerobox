// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

contract MockUSDCTest is Test {
    MockUSDC internal usdc;
    address internal alice = makeAddr("alice");

    function setUp() public {
        usdc = new MockUSDC();
    }

    function test_FaucetMintsSixDecimals() public {
        assertEq(usdc.decimals(), 6);
        assertEq(usdc.name(), "Mock USDC");
        assertEq(usdc.symbol(), "USDC");

        uint256 amount = 1_500 * 1e6;
        vm.expectEmit(true, false, false, true);
        emit MockUSDC.FaucetMinted(alice, amount);

        usdc.faucet(alice, amount);
        assertEq(usdc.balanceOf(alice), amount);
        assertEq(usdc.totalSupply(), amount);
    }

    function test_RevertWhen_FaucetExceedsCapOrZero() public {
        vm.expectRevert(MockUSDC.ZeroAddress.selector);
        usdc.faucet(address(0), 1e6);

        vm.expectRevert(MockUSDC.InvalidAmount.selector);
        usdc.faucet(alice, 0);

        uint256 overCap = usdc.MAX_FAUCET_AMOUNT() + 1;
        vm.expectRevert(
            abi.encodeWithSelector(
                MockUSDC.FaucetCapExceeded.selector,
                overCap,
                usdc.MAX_FAUCET_AMOUNT()
            )
        );
        usdc.faucet(alice, overCap);
    }

    function testFuzz_Faucet(address to, uint256 amount) public {
        vm.assume(to != address(0));
        amount = bound(amount, 1, usdc.MAX_FAUCET_AMOUNT());

        usdc.faucet(to, amount);
        assertEq(usdc.balanceOf(to), amount);
    }
}
