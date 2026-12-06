// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {DeviceRegistry} from "../src/DeviceRegistry.sol";
import {CampaignEscrow} from "../src/CampaignEscrow.sol";

contract CampaignEscrowTest is Test {
    DeviceRegistry internal registry;
    CampaignEscrow internal escrow;

    address internal admin = makeAddr("admin");
    address internal aggregator = makeAddr("aggregator");
    address internal advertiser = makeAddr("advertiser");
    address internal host = makeAddr("host");
    address internal stranger = makeAddr("stranger");

    uint256 internal devicePk = 0xDEADBEEF;
    address internal device;

    uint64 internal constant CW = 30;
    uint64 internal constant GRACE = 60;
    bytes32 internal constant MEDIA = keccak256("video-ad-v1.mp4");
    bytes32 internal constant PAY_REF = keccak256("order-1");

    function setUp() public {
        vm.chainId(84532);
        vm.warp(1_710_000_000);
        registry = new DeviceRegistry(admin, aggregator);
        escrow = new CampaignEscrow(address(registry), admin, aggregator, CW, GRACE);
        device = vm.addr(devicePk);

        bytes32 inner = keccak256(abi.encodePacked(host, block.chainid, address(registry)));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(devicePk, keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", inner)));
        vm.prank(aggregator);
        registry.registerDevice(device, host, abi.encodePacked(r, s, v));
    }

    function _create(uint128 budget, uint64 price) internal returns (uint256 id) {
        vm.prank(aggregator);
        id = escrow.createCampaign(advertiser, MEDIA, budget, price, uint64(block.timestamp + 3600), PAY_REF);
    }

    function _settle(uint256 id, uint32 plays, bytes32 root) internal returns (uint256) {
        vm.prank(aggregator);
        return escrow.settle(id, device, plays, root);
    }

    function test_CreateCampaign_OperatorRecordsForAdvertiser() public {
        vm.expectEmit(true, true, false, true);
        emit CampaignEscrow.CampaignCreated(
            1, advertiser, MEDIA, 100_000, 1_000, uint64(block.timestamp + 3600), PAY_REF
        );
        uint256 id = _create(100_000, 1_000);
        (address adv,, uint128 budget,,, bool active) = escrow.campaigns(id);
        assertEq(adv, advertiser);
        assertEq(budget, 100_000);
        assertTrue(active);
    }

    function test_RevertWhen_CreateCampaignNotAggregator() public {
        bytes32 role = escrow.AGGREGATOR_ROLE();
        vm.prank(advertiser);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, advertiser, role)
        );
        escrow.createCampaign(advertiser, MEDIA, 100_000, 1_000, uint64(block.timestamp + 3600), PAY_REF);
    }

    function test_RevertWhen_CreateCampaignInvalid() public {
        vm.startPrank(aggregator);
        vm.expectRevert(CampaignEscrow.ZeroAddress.selector);
        escrow.createCampaign(address(0), MEDIA, 100, 1, uint64(block.timestamp + 1), PAY_REF);
        vm.expectRevert(CampaignEscrow.InvalidMediaHash.selector);
        escrow.createCampaign(advertiser, bytes32(0), 100, 1, uint64(block.timestamp + 1), PAY_REF);
        vm.expectRevert(CampaignEscrow.InvalidBudgetOrPrice.selector);
        escrow.createCampaign(advertiser, MEDIA, 1, 2, uint64(block.timestamp + 1), PAY_REF);
        vm.expectRevert(CampaignEscrow.InvalidEndsAt.selector);
        escrow.createCampaign(advertiser, MEDIA, 100, 1, uint64(block.timestamp), PAY_REF);
        vm.expectRevert(CampaignEscrow.InvalidEndsAt.selector);
        escrow.createCampaign(advertiser, MEDIA, 100, 1, type(uint64).max, PAY_REF);
        vm.stopPrank();
    }

    function test_Settle_Splits80_20_DeductsBudget() public {
        uint256 id = _create(100_000, 1_000);
        vm.expectEmit(true, true, true, true);
        emit CampaignEscrow.Settled(
            1, id, device, host, 10, 8_000, 2_000, keccak256("r1"), uint64(block.timestamp + CW)
        );
        uint256 pid = _settle(id, 10, keccak256("r1"));
        (address h,, uint128 amount,, bool disputed, bool slashed) = escrow.payouts(pid);
        assertEq(h, host);
        assertEq(amount, 8_000);
        assertFalse(disputed || slashed);
        (,, uint128 budget,,,) = escrow.campaigns(id);
        assertEq(budget, 90_000);
    }

    function test_Settle_CapsToRemainingBudget() public {
        uint256 id = _create(5_000, 1_000);
        uint256 pid = _settle(id, 10, keccak256("r1"));
        (,, uint128 amount,,,) = escrow.payouts(pid);
        assertEq(amount, 4_000);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.InsufficientCampaignBudget.selector, id));
        _settle(id, 1, keccak256("r2"));
    }

    function test_RevertWhen_SettleReplayNonAggregatorInactiveOrLate() public {
        uint256 id = _create(100_000, 1_000);
        _settle(id, 1, keccak256("r1"));
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.ProofRootAlreadyUsed.selector, keccak256("r1")));
        _settle(id, 1, keccak256("r1"));

        vm.prank(stranger);
        vm.expectRevert();
        escrow.settle(id, device, 1, keccak256("r2"));

        vm.prank(admin);
        registry.setActive(device, false);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.DeviceNotActive.selector, device));
        _settle(id, 1, keccak256("r3"));
        vm.prank(admin);
        registry.setActive(device, true);

        vm.warp(block.timestamp + 3600 + GRACE);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.SettlementGracePeriodExpired.selector, id));
        _settle(id, 1, keccak256("r4"));
    }

    function test_Dispute_SlashRefundsBudget() public {
        uint256 id = _create(100_000, 1_000);
        uint256 pid = _settle(id, 10, keccak256("r1"));

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.UnauthorizedCaller.selector, stranger));
        escrow.flagDispute(pid, keccak256("evidence"));

        vm.prank(aggregator); // backend acts for Google-authenticated admins
        escrow.flagDispute(pid, keccak256("evidence"));
        vm.prank(admin);
        escrow.resolveDispute(pid, true);

        (,,,,, bool slashed) = escrow.payouts(pid);
        assertTrue(slashed);
        (,, uint128 budget,,,) = escrow.campaigns(id);
        assertEq(budget, 98_000);

        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.PayoutNotDisputed.selector, pid));
        escrow.resolveDispute(pid, false);
    }

    function test_Dispute_RejectAndWindow() public {
        uint256 id = _create(100_000, 1_000);
        uint256 pid = _settle(id, 10, keccak256("r1"));
        vm.prank(admin);
        escrow.flagDispute(pid, keccak256("e"));
        vm.prank(admin);
        escrow.resolveDispute(pid, false);
        (,,,, bool disputed,) = escrow.payouts(pid);
        assertFalse(disputed);

        vm.warp(block.timestamp + CW);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.ChallengeWindowExpired.selector, pid));
        escrow.flagDispute(pid, keccak256("e"));
    }

    function test_SetActive_OpsOnly() public {
        uint256 id = _create(100_000, 1_000);
        vm.prank(advertiser);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.UnauthorizedCaller.selector, advertiser));
        escrow.setActive(id, false);
        vm.prank(aggregator);
        escrow.setActive(id, false);
        (,,,,, bool active) = escrow.campaigns(id);
        assertFalse(active);
    }

    function testFuzz_SettleSplit_NoDust(uint32 plays, uint64 price) public {
        vm.assume(plays > 0 && price > 0);
        uint128 budget = type(uint128).max;
        uint256 id = _create(budget, price);
        _settle(id, plays, keccak256("fz"));
        (,, uint128 left,,,) = escrow.campaigns(id);
        uint256 gross = uint256(plays) * price;
        assertEq(budget - left, gross);
    }
}
