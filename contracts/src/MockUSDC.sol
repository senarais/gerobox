// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockUSDC is ERC20 {
    uint256 public constant MAX_FAUCET_AMOUNT = 100_000 * 1e6;

    event FaucetMinted(address indexed to, uint256 amount);

    error ZeroAddress();
    error InvalidAmount();
    error FaucetCapExceeded(uint256 requested, uint256 maxAllowed);

    constructor() ERC20("Mock USDC", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function faucet(address to, uint256 amount) external {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert InvalidAmount();
        if (amount > MAX_FAUCET_AMOUNT) {
            revert FaucetCapExceeded(amount, MAX_FAUCET_AMOUNT);
        }

        _mint(to, amount);
        emit FaucetMinted(to, amount);
    }
}
