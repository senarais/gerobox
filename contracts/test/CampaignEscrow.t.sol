// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {MockUSDC} from "../src/MockUSDC.sol";
import {DeviceRegistry} from "../src/DeviceRegistry.sol";
import {CampaignEscrow} from "../src/CampaignEscrow.sol";

/// @dev Malicious ERC-20 that attempts to re-enter CampaignEscrow during transfer/transferFrom.
contract ReentrantToken is ERC20 {
    CampaignEscrow public target;
    bytes public attackCalldata;
    bool public armed;
    bool public reenterSucceeded;
    bytes public reenterRevertData;

    constructor() ERC20("Reentrant", "RNT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(CampaignEscrow target_, bytes calldata data_) external {
        target = target_;
        attackCalldata = data_;
        armed = true;
        reenterSucceeded = false;
        reenterRevertData = "";
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (armed && from != address(0) && to != address(0)) {
            armed = false;
            (bool ok, bytes memory ret) = address(target).call(attackCalldata);
            reenterSucceeded = ok;
            reenterRevertData = ret;
        }
    }
}

contract CampaignEscrowTest is Test {
    MockUSDC internal usdc;
    DeviceRegistry internal registry;
    CampaignEscrow internal escrow;

    address internal admin = makeAddr("admin");
    address internal aggregator = makeAddr("aggregator");
    address internal advertiser = makeAddr("advertiser");
    address internal host = makeAddr("host");
    address internal treasury = makeAddr("treasury");
    address internal stranger = makeAddr("stranger");

    uint256 internal devicePk = 0xDEADBEEF;
    address internal device;

    uint64 internal constant CHALLENGE_WINDOW = 30;
    uint64 internal constant SETTLE_GRACE_PERIOD = 60;
    bytes32 internal constant MEDIA_HASH = keccak256("video-ad-v1.mp4");

    function setUp() public {
        vm.chainId(84532);
        vm.warp(1_710_000_000);

        usdc = new MockUSDC();
        registry = new DeviceRegistry(admin);
        escrow = new CampaignEscrow(
            address(usdc),
            address(registry),
            admin,
            aggregator,
            CHALLENGE_WINDOW,
            SETTLE_GRACE_PERIOD
        );

        device = vm.addr(devicePk);
        _registerDevice(devicePk, host);

        usdc.faucet(advertiser, 100_000 * 1e6);
        vm.prank(advertiser);
        usdc.approve(address(escrow), type(uint256).max);
    }

    function _registerDevice(uint256 pk, address hostAddr) internal {
        bytes32 innerHash = keccak256(abi.encodePacked(hostAddr, block.chainid, address(registry)));
        bytes32 digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", innerHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        vm.prank(hostAddr);
        registry.registerDevice(vm.addr(pk), abi.encodePacked(r, s, v));
    }

    function _createDefaultCampaign(uint128 budget, uint64 pricePerPlay, uint64 duration)
        internal
        returns (uint256 id, uint64 endsAt)
    {
        endsAt = uint64(block.timestamp) + duration;
        vm.prank(advertiser);
        id = escrow.createCampaign(MEDIA_HASH, budget, pricePerPlay, endsAt);
    }

    // #7
    function test_CreateCampaign_LocksEscrow() public {
        uint128 budget = 1_000 * 1e6;
        uint64 pricePerPlay = 1 * 1e6;
        uint64 endsAt = uint64(block.timestamp) + 1 days;

        uint256 advBefore = usdc.balanceOf(advertiser);

        vm.expectEmit(true, true, false, true);
        emit CampaignEscrow.CampaignCreated(1, advertiser, MEDIA_HASH, budget, pricePerPlay, endsAt);

        vm.prank(advertiser);
        uint256 id = escrow.createCampaign(MEDIA_HASH, budget, pricePerPlay, endsAt);

        assertEq(id, 1);
        assertEq(escrow.nextCampaignId(), 2);
        assertEq(usdc.balanceOf(address(escrow)), budget);
        assertEq(usdc.balanceOf(advertiser), advBefore - budget);

        (
            address storedAdv,
            bytes32 storedHash,
            uint128 storedBudget,
            uint64 storedPrice,
            uint64 storedEndsAt,
            bool active
        ) = escrow.campaigns(id);
        assertEq(storedAdv, advertiser);
        assertEq(storedHash, MEDIA_HASH);
        assertEq(storedBudget, budget);
        assertEq(storedPrice, pricePerPlay);
        assertEq(storedEndsAt, endsAt);
        assertTrue(active);

        // Input validation reverts
        vm.startPrank(advertiser);
        vm.expectRevert(CampaignEscrow.InvalidMediaHash.selector);
        escrow.createCampaign(bytes32(0), budget, pricePerPlay, endsAt);

        vm.expectRevert(CampaignEscrow.InvalidBudgetOrPrice.selector);
        escrow.createCampaign(MEDIA_HASH, 0, pricePerPlay, endsAt);

        vm.expectRevert(CampaignEscrow.InvalidBudgetOrPrice.selector);
        escrow.createCampaign(MEDIA_HASH, 5e5, 1e6, endsAt);

        vm.expectRevert(CampaignEscrow.InvalidEndsAt.selector);
        escrow.createCampaign(MEDIA_HASH, budget, pricePerPlay, uint64(block.timestamp));
        vm.stopPrank();
    }

    // #8
    function test_Settle_Splits80_20_AndCreatesPendingPayout() public {
        (uint256 cid,) = _createDefaultCampaign(1_000 * 1e6, 2 * 1e6, 1 days);
        bytes32 root = keccak256("batch-1");

        uint32 plays = 50; // gross = 100 USDC -> host 80 USDC, fee 20 USDC
        uint128 expectedHost = 80 * 1e6;
        uint128 expectedFee = 20 * 1e6;
        uint64 expectedUnlock = uint64(block.timestamp) + CHALLENGE_WINDOW;

        vm.expectEmit(true, true, true, true);
        emit CampaignEscrow.Settled(
            1, cid, device, host, plays, expectedHost, expectedFee, root, expectedUnlock
        );

        vm.prank(aggregator);
        uint256 pid = escrow.settle(cid, device, plays, root);

        assertEq(pid, 1);
        assertTrue(escrow.usedRoots(root));
        assertEq(escrow.accumulatedPlatformFee(), expectedFee);

        (,, uint128 remainingBudget,,,) = escrow.campaigns(cid);
        assertEq(remainingBudget, 900 * 1e6);

        (
            address pHost,
            uint256 pCid,
            uint128 pAmount,
            uint64 pUnlock,
            bool pDisputed,
            bool pClaimed
        ) = escrow.payouts(pid);
        assertEq(pHost, host);
        assertEq(pCid, cid);
        assertEq(pAmount, expectedHost);
        assertEq(pUnlock, expectedUnlock);
        assertFalse(pDisputed);
        assertFalse(pClaimed);
    }

    // #9
    function test_RevertWhen_SettleReplayProofRoot() public {
        (uint256 cid,) = _createDefaultCampaign(1_000 * 1e6, 1 * 1e6, 1 days);
        bytes32 root = keccak256("unique-root");

        vm.prank(aggregator);
        escrow.settle(cid, device, 10, root);

        vm.prank(aggregator);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.ProofRootAlreadyUsed.selector, root));
        escrow.settle(cid, device, 10, root);
    }

    // #10
    function test_Settle_CapsToRemainingBudget() public {
        // Odd budget to also assert zero dust loss
        uint128 budget = 10_000_003; // 10.000003 USDC
        (uint256 cid,) = _createDefaultCampaign(budget, 4_000_000, 1 days);

        // plays * pricePerPlay = 12_000_000 > budget; should cap to 10_000_003
        vm.prank(aggregator);
        uint256 pid = escrow.settle(cid, device, 3, keccak256("cap-batch"));

        (,, uint128 remainingBudget,,,) = escrow.campaigns(cid);
        assertEq(remainingBudget, 0);

        (,, uint128 hostAmount,,,) = escrow.payouts(pid);
        uint256 feeAmount = escrow.accumulatedPlatformFee();
        assertEq(uint256(hostAmount) + feeAmount, budget);
        assertEq(hostAmount, (uint256(budget) * 8_000) / 10_000);

        // Next settle reverts InsufficientCampaignBudget
        vm.prank(aggregator);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.InsufficientCampaignBudget.selector, cid)
        );
        escrow.settle(cid, device, 1, keccak256("after-empty"));
    }

    // #11
    function test_RevertWhen_SettleNonAggregatorOrInactiveDevice() public {
        (uint256 cid, uint64 endsAt) = _createDefaultCampaign(1_000 * 1e6, 1 * 1e6, 1 days);

        // Non-aggregator reverts AccessControlUnauthorizedAccount
        bytes32 aggRole = escrow.AGGREGATOR_ROLE();
        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, aggRole
            )
        );
        escrow.settle(cid, device, 5, keccak256("r1"));

        // Deactivate device -> DeviceNotActive
        vm.prank(admin);
        registry.setActive(device, false);

        vm.prank(aggregator);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.DeviceNotActive.selector, device));
        escrow.settle(cid, device, 5, keccak256("r2"));

        // Re-activate and test other guards
        vm.prank(admin);
        registry.setActive(device, true);

        vm.startPrank(aggregator);
        vm.expectRevert(CampaignEscrow.ZeroPlays.selector);
        escrow.settle(cid, device, 0, keccak256("r3"));

        vm.expectRevert(CampaignEscrow.InvalidProofRoot.selector);
        escrow.settle(cid, device, 5, bytes32(0));

        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.CampaignNotFound.selector, 999));
        escrow.settle(999, device, 5, keccak256("r4"));

        // Warp past endsAt + SETTLE_GRACE_PERIOD -> SettlementGracePeriodExpired
        vm.warp(uint256(endsAt) + SETTLE_GRACE_PERIOD);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.SettlementGracePeriodExpired.selector, cid)
        );
        escrow.settle(cid, device, 5, keccak256("r5"));
        vm.stopPrank();
    }

    // #12
    function test_Claim_BatchAfterUnlockAt() public {
        (uint256 cid,) = _createDefaultCampaign(1_000 * 1e6, 10 * 1e6, 1 days);

        vm.startPrank(aggregator);
        uint256 id1 = escrow.settle(cid, device, 5, keccak256("b1")); // host 40 USDC
        uint256 id2 = escrow.settle(cid, device, 10, keccak256("b2")); // host 80 USDC
        uint256 id3 = escrow.settle(cid, device, 2, keccak256("b3")); // host 16 USDC
        vm.stopPrank();

        uint256[] memory empty = new uint256[](0);
        vm.prank(host);
        vm.expectRevert(CampaignEscrow.EmptyPayoutList.selector);
        escrow.claim(empty);

        uint256[] memory ids = new uint256[](2);
        ids[0] = id1;
        ids[1] = id2;

        // Wrong host reverts
        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.NotPayoutHost.selector, id1, stranger)
        );
        escrow.claim(ids);

        // Before unlockAt reverts PayoutStillLocked
        (,,, uint64 unlockAt,,) = escrow.payouts(id1);
        vm.prank(host);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.PayoutStillLocked.selector, id1, unlockAt)
        );
        escrow.claim(ids);

        // At unlockAt succeeds with single combined transfer
        vm.warp(unlockAt);
        vm.expectEmit(true, true, false, true);
        emit CampaignEscrow.Claimed(id1, host, 40 * 1e6);
        vm.expectEmit(true, true, false, true);
        emit CampaignEscrow.Claimed(id2, host, 80 * 1e6);

        vm.prank(host);
        escrow.claim(ids);
        assertEq(usdc.balanceOf(host), 120 * 1e6);

        // Re-claiming reverts PayoutAlreadyFinalized
        vm.prank(host);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.PayoutAlreadyFinalized.selector, id1)
        );
        escrow.claim(ids);

        // Duplicate payoutId in same array reverts PayoutAlreadyFinalized
        uint256[] memory dupIds = new uint256[](2);
        dupIds[0] = id3;
        dupIds[1] = id3;
        vm.prank(host);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.PayoutAlreadyFinalized.selector, id3)
        );
        escrow.claim(dupIds);
    }

    // #13
    function test_Dispute_SlashRefundsCampaignBudget() public {
        (uint256 cid,) = _createDefaultCampaign(1_000 * 1e6, 10 * 1e6, 1 days);

        vm.prank(aggregator);
        uint256 pid = escrow.settle(cid, device, 10, keccak256("fraud-batch")); // gross 100, host 80, fee 20

        bytes32 evidence = keccak256("black-screen-proof");

        // Non-admin cannot flag dispute
        bytes32 adminRole = escrow.ADMIN_ROLE();
        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, stranger, adminRole
            )
        );
        escrow.flagDispute(pid, evidence);

        // Zero evidence reverts
        vm.prank(admin);
        vm.expectRevert(CampaignEscrow.InvalidEvidenceHash.selector);
        escrow.flagDispute(pid, bytes32(0));

        // Admin flags dispute within CHALLENGE_WINDOW
        vm.expectEmit(true, false, false, true);
        emit CampaignEscrow.DisputeFlagged(pid, evidence);
        vm.prank(admin);
        escrow.flagDispute(pid, evidence);

        // Even after unlockAt, claim reverts PayoutIsDisputed
        vm.warp(block.timestamp + CHALLENGE_WINDOW + 1);
        uint256[] memory ids = new uint256[](1);
        ids[0] = pid;
        vm.prank(host);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.PayoutIsDisputed.selector, pid));
        escrow.claim(ids);

        // Slash refunds host 80% back to campaign.budget and permanently finalizes payout
        vm.expectEmit(true, false, false, true);
        emit CampaignEscrow.DisputeResolved(pid, true, 80 * 1e6);
        vm.prank(admin);
        escrow.resolveDispute(pid, true);

        (,, uint128 budgetAfterSlash,,,) = escrow.campaigns(cid);
        assertEq(budgetAfterSlash, 980 * 1e6); // 1000 - 100 + 80

        (,,,, bool disputed, bool claimed) = escrow.payouts(pid);
        assertTrue(disputed);
        assertTrue(claimed);

        // Claim now reverts PayoutAlreadyFinalized; second resolve reverts PayoutNotDisputed
        vm.prank(host);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.PayoutAlreadyFinalized.selector, pid)
        );
        escrow.claim(ids);

        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.PayoutNotDisputed.selector, pid));
        escrow.resolveDispute(pid, false);
    }

    // #14
    function test_Dispute_RejectUnlocksPayout() public {
        (uint256 cid,) = _createDefaultCampaign(1_000 * 1e6, 10 * 1e6, 1 days);

        vm.prank(aggregator);
        uint256 pid = escrow.settle(cid, device, 5, keccak256("valid-batch")); // host 40 USDC

        vm.prank(admin);
        escrow.flagDispute(pid, keccak256("false-alarm"));

        vm.expectEmit(true, false, false, true);
        emit CampaignEscrow.DisputeResolved(pid, false, 0);
        vm.prank(admin);
        escrow.resolveDispute(pid, false);

        // Also check flagDispute after unlockAt reverts ChallengeWindowExpired
        vm.warp(block.timestamp + CHALLENGE_WINDOW);
        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.ChallengeWindowExpired.selector, pid)
        );
        escrow.flagDispute(pid, keccak256("too-late"));

        uint256[] memory ids = new uint256[](1);
        ids[0] = pid;
        vm.prank(host);
        escrow.claim(ids);
        assertEq(usdc.balanceOf(host), 40 * 1e6);
    }

    // #15
    function test_WithdrawRemaining_EnforcesGracePeriod() public {
        (uint256 cid, uint64 endsAt) = _createDefaultCampaign(500 * 1e6, 10 * 1e6, 1 hours);

        vm.prank(aggregator);
        escrow.settle(cid, device, 10, keccak256("partial")); // spends 100 USDC, 400 remaining

        // Non-advertiser reverts
        vm.prank(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.NotCampaignAdvertiser.selector, cid, stranger)
        );
        escrow.withdrawRemaining(cid);

        // At endsAt (before grace period ends) -> reverts GracePeriodNotElapsed
        uint64 withdrawableAt = endsAt + SETTLE_GRACE_PERIOD;
        vm.warp(endsAt);
        vm.prank(advertiser);
        vm.expectRevert(
            abi.encodeWithSelector(
                CampaignEscrow.GracePeriodNotElapsed.selector, cid, withdrawableAt
            )
        );
        escrow.withdrawRemaining(cid);

        // Aggregator can still settle during grace period
        vm.prank(aggregator);
        escrow.settle(cid, device, 5, keccak256("last-batch-in-grace")); // spends 50 USDC, 350 left

        // At endsAt + SETTLE_GRACE_PERIOD -> succeeds
        vm.warp(withdrawableAt);
        uint256 advBefore = usdc.balanceOf(advertiser);

        vm.expectEmit(true, true, false, true);
        emit CampaignEscrow.RemainingWithdrawn(cid, advertiser, 350 * 1e6);
        vm.prank(advertiser);
        escrow.withdrawRemaining(cid);

        assertEq(usdc.balanceOf(advertiser), advBefore + 350 * 1e6);
        (,, uint128 remBudget,,, bool active) = escrow.campaigns(cid);
        assertEq(remBudget, 0);
        assertFalse(active);

        // Second withdraw reverts NothingToWithdraw
        vm.prank(advertiser);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.NothingToWithdraw.selector, cid));
        escrow.withdrawRemaining(cid);
    }

    // #16
    function test_WithdrawPlatformFee_DefaultAdminOnly() public {
        (uint256 cid,) = _createDefaultCampaign(500 * 1e6, 10 * 1e6, 1 hours);
        vm.prank(aggregator);
        escrow.settle(cid, device, 10, keccak256("fee-batch")); // fee = 20 USDC

        // Non-default-admin (aggregator, stranger) reverts
        bytes32 defaultAdminRole = escrow.DEFAULT_ADMIN_ROLE();
        vm.prank(aggregator);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector,
                aggregator,
                defaultAdminRole
            )
        );
        escrow.withdrawPlatformFee(treasury);

        // Zero destination reverts
        vm.prank(admin);
        vm.expectRevert(CampaignEscrow.ZeroAddress.selector);
        escrow.withdrawPlatformFee(address(0));

        // DEFAULT_ADMIN_ROLE succeeds
        vm.expectEmit(true, false, false, true);
        emit CampaignEscrow.PlatformFeeWithdrawn(treasury, 20 * 1e6);
        vm.prank(admin);
        escrow.withdrawPlatformFee(treasury);

        assertEq(usdc.balanceOf(treasury), 20 * 1e6);
        assertEq(escrow.accumulatedPlatformFee(), 0);

        // Second call reverts NothingToWithdraw(0)
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.NothingToWithdraw.selector, 0));
        escrow.withdrawPlatformFee(treasury);
    }

    function test_SetActive_AdvertiserAndAdminOnly() public {
        (uint256 cid,) = _createDefaultCampaign(100 * 1e6, 1 * 1e6, 1 hours);

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(CampaignEscrow.UnauthorizedCaller.selector, stranger));
        escrow.setActive(cid, false);

        vm.expectEmit(true, false, false, true);
        emit CampaignEscrow.CampaignStatusUpdated(cid, false);
        vm.prank(advertiser);
        escrow.setActive(cid, false);
        (,,,,, bool active1) = escrow.campaigns(cid);
        assertFalse(active1);

        vm.prank(admin);
        escrow.setActive(cid, true);
        (,,,,, bool active2) = escrow.campaigns(cid);
        assertTrue(active2);
    }

    function test_ReentrancyGuard_BlocksClaimAndWithdrawReentrancy() public {
        ReentrantToken rToken = new ReentrantToken();
        CampaignEscrow rEscrow = new CampaignEscrow(
            address(rToken),
            address(registry),
            admin,
            aggregator,
            CHALLENGE_WINDOW,
            SETTLE_GRACE_PERIOD
        );

        rToken.mint(advertiser, 1_000 * 1e6);
        vm.prank(advertiser);
        rToken.approve(address(rEscrow), type(uint256).max);

        uint64 endsAt = uint64(block.timestamp) + 1 hours;
        vm.prank(advertiser);
        uint256 cid = rEscrow.createCampaign(MEDIA_HASH, 500 * 1e6, 10 * 1e6, endsAt);

        vm.prank(aggregator);
        uint256 pid = rEscrow.settle(cid, device, 10, keccak256("reenter-root"));

        // Attempt re-entry into claim() during token transfer
        vm.warp(block.timestamp + CHALLENGE_WINDOW);
        uint256[] memory ids = new uint256[](1);
        ids[0] = pid;
        rToken.arm(rEscrow, abi.encodeCall(CampaignEscrow.claim, (ids)));

        vm.prank(host);
        rEscrow.claim(ids);
        assertFalse(rToken.reenterSucceeded());
        assertEq(
            bytes4(rToken.reenterRevertData()),
            ReentrancyGuard.ReentrancyGuardReentrantCall.selector
        );

        // Attempt re-entry into withdrawPlatformFee() during withdrawRemaining()
        // Grant DEFAULT_ADMIN_ROLE to rToken so onlyRole passes and nonReentrant is directly exercised
        bytes32 defaultAdminRole = rEscrow.DEFAULT_ADMIN_ROLE();
        vm.prank(admin);
        rEscrow.grantRole(defaultAdminRole, address(rToken));

        vm.warp(uint256(endsAt) + SETTLE_GRACE_PERIOD);
        rToken.arm(rEscrow, abi.encodeCall(CampaignEscrow.withdrawPlatformFee, (treasury)));

        vm.prank(advertiser);
        rEscrow.withdrawRemaining(cid);
        assertFalse(rToken.reenterSucceeded());
        assertEq(
            bytes4(rToken.reenterRevertData()),
            ReentrancyGuard.ReentrancyGuardReentrantCall.selector
        );
    }

    function testFuzz_SettleSplit_ZeroDustLoss(
        uint128 budget,
        uint64 pricePerPlay,
        uint32 plays
    ) public {
        pricePerPlay = uint64(bound(pricePerPlay, 1, 10_000 * 1e6));
        budget = uint128(bound(budget, pricePerPlay, 100_000 * 1e6));
        plays = uint32(bound(plays, 1, 100_000));

        (uint256 cid,) = _createDefaultCampaign(budget, pricePerPlay, 1 days);
        bytes32 root = keccak256(abi.encode(budget, pricePerPlay, plays));

        vm.prank(aggregator);
        uint256 pid = escrow.settle(cid, device, plays, root);

        uint256 rawGross = uint256(plays) * uint256(pricePerPlay);
        uint256 expectedGross = rawGross > budget ? budget : rawGross;

        (,, uint128 remainingBudget,,,) = escrow.campaigns(cid);
        (,, uint128 hostAmount,,,) = escrow.payouts(pid);
        uint256 feeAmount = escrow.accumulatedPlatformFee();

        // Zero dust loss & exact conservation of funds
        assertEq(uint256(hostAmount) + feeAmount, expectedGross);
        assertEq(uint256(remainingBudget) + expectedGross, budget);
        assertEq(
            usdc.balanceOf(address(escrow)),
            uint256(remainingBudget) + uint256(hostAmount) + feeAmount
        );
    }

    function test_Settle_OneWeiDustAndZeroClaim() public {
        // Budget = 5 wei, pricePerPlay = 4 wei -> first settle leaves 1 wei remaining
        (uint256 cid,) = _createDefaultCampaign(5, 4, 1 days);

        vm.prank(aggregator);
        escrow.settle(cid, device, 1, keccak256("first-4-wei"));

        // Second settle caps to 1 wei -> hostAmount = 0, feeAmount = 1, budget = 0
        vm.prank(aggregator);
        uint256 dustPid = escrow.settle(cid, device, 1, keccak256("dust-1-wei"));

        (,, uint128 remBudget,,,) = escrow.campaigns(cid);
        assertEq(remBudget, 0);

        (,, uint128 dustHostAmount, uint64 unlockAt,,) = escrow.payouts(dustPid);
        assertEq(dustHostAmount, 0);
        // 4 wei -> host 3, fee 1; 1 wei -> host 0, fee 1 => total fee = 2
        assertEq(escrow.accumulatedPlatformFee(), 2);

        // Claiming 0-amount payout after unlockAt succeeds without reverting
        vm.warp(unlockAt);
        uint256[] memory ids = new uint256[](1);
        ids[0] = dustPid;
        vm.prank(host);
        escrow.claim(ids);
        (,,,,, bool claimed) = escrow.payouts(dustPid);
        assertTrue(claimed);
    }

    function test_WithdrawRemaining_AfterPostWithdrawSlash() public {
        (uint256 cid, uint64 endsAt) = _createDefaultCampaign(500 * 1e6, 10 * 1e6, 1 hours);

        // Settle near end of grace period so dispute stays open past withdrawableAt
        vm.warp(uint256(endsAt) + SETTLE_GRACE_PERIOD - 5);
        vm.prank(aggregator);
        uint256 pid = escrow.settle(cid, device, 10, keccak256("late-fraud")); // gross 100, host 80

        vm.prank(admin);
        escrow.flagDispute(pid, keccak256("evidence"));

        // Advertiser withdraws initial remainder (400 USDC) at endsAt + SETTLE_GRACE_PERIOD
        vm.warp(uint256(endsAt) + SETTLE_GRACE_PERIOD);
        uint256 advBefore = usdc.balanceOf(advertiser);
        vm.prank(advertiser);
        escrow.withdrawRemaining(cid);
        assertEq(usdc.balanceOf(advertiser), advBefore + 400 * 1e6);

        // Admin slashes disputed payout -> 80 USDC returns to campaign.budget
        vm.prank(admin);
        escrow.resolveDispute(pid, true);

        // Advertiser calls withdrawRemaining a second time and recovers the 80 USDC
        vm.prank(advertiser);
        escrow.withdrawRemaining(cid);
        assertEq(usdc.balanceOf(advertiser), advBefore + 480 * 1e6);
    }

    function test_ExactTimestampBoundaries() public {
        (uint256 cid, uint64 endsAt) = _createDefaultCampaign(500 * 1e6, 10 * 1e6, 1 hours);
        uint64 graceEnd = endsAt + SETTLE_GRACE_PERIOD;

        // At graceEnd - 1: settle succeeds, withdrawRemaining reverts
        vm.warp(graceEnd - 1);
        vm.prank(aggregator);
        uint256 pid = escrow.settle(cid, device, 5, keccak256("at-grace-minus-1"));
        (,,, uint64 unlockAt,,) = escrow.payouts(pid);

        vm.prank(advertiser);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.GracePeriodNotElapsed.selector, cid, graceEnd)
        );
        escrow.withdrawRemaining(cid);

        // At graceEnd: settle reverts, withdrawRemaining succeeds
        vm.warp(graceEnd);
        vm.prank(aggregator);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.SettlementGracePeriodExpired.selector, cid)
        );
        escrow.settle(cid, device, 1, keccak256("at-grace-exact"));

        vm.prank(advertiser);
        escrow.withdrawRemaining(cid);

        // At unlockAt - 1: claim reverts, flagDispute succeeds
        vm.warp(unlockAt - 1);
        uint256[] memory ids = new uint256[](1);
        ids[0] = pid;
        vm.prank(host);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.PayoutStillLocked.selector, pid, unlockAt)
        );
        escrow.claim(ids);

        vm.prank(admin);
        escrow.flagDispute(pid, keccak256("just-in-time"));
        vm.prank(admin);
        escrow.resolveDispute(pid, false);

        // At unlockAt: flagDispute reverts, claim succeeds
        vm.warp(unlockAt);
        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(CampaignEscrow.ChallengeWindowExpired.selector, pid)
        );
        escrow.flagDispute(pid, keccak256("one-sec-late"));

        vm.prank(host);
        escrow.claim(ids);
        assertEq(usdc.balanceOf(host), 40 * 1e6);
    }

    function test_Settle_AllowsPausedCampaignWithinGrace() public {
        (uint256 cid,) = _createDefaultCampaign(200 * 1e6, 10 * 1e6, 1 hours);

        vm.prank(advertiser);
        escrow.setActive(cid, false);

        vm.prank(aggregator);
        uint256 pid = escrow.settle(cid, device, 5, keccak256("paused-still-settles"));
        assertEq(pid, 1);
    }

    function test_CreateCampaign_EndsAtOverflowGuard() public {
        uint64 overflowEndsAt = type(uint64).max - SETTLE_GRACE_PERIOD + 1;
        vm.prank(advertiser);
        vm.expectRevert(CampaignEscrow.InvalidEndsAt.selector);
        escrow.createCampaign(MEDIA_HASH, 100 * 1e6, 1 * 1e6, overflowEndsAt);
    }

    function test_SolvencyInvariant_FullLifecycle() public {
        (uint256 cid1, uint64 endsAt1) = _createDefaultCampaign(1_000 * 1e6, 10 * 1e6, 1 hours);
        (uint256 cid2,) = _createDefaultCampaign(500 * 1e6, 5 * 1e6, 2 hours);
        _assertSolvency(cid1, cid2, 0);

        vm.startPrank(aggregator);
        uint256 p1 = escrow.settle(cid1, device, 20, keccak256("inv-1")); // 200 -> 160 host / 40 fee
        uint256 p2 = escrow.settle(cid1, device, 10, keccak256("inv-2")); // 100 -> 80 host / 20 fee
        uint256 p3 = escrow.settle(cid2, device, 15, keccak256("inv-3")); // 75 -> 60 host / 15 fee
        vm.stopPrank();
        _assertSolvency(cid1, cid2, 3);

        // Dispute p2 (slash) & p3 (reject)
        vm.startPrank(admin);
        escrow.flagDispute(p2, keccak256("ev-2"));
        escrow.flagDispute(p3, keccak256("ev-3"));
        escrow.resolveDispute(p2, true);
        escrow.resolveDispute(p3, false);
        vm.stopPrank();
        _assertSolvency(cid1, cid2, 3);

        // Claim p1 & p3
        vm.warp(block.timestamp + CHALLENGE_WINDOW);
        uint256[] memory claimIds = new uint256[](2);
        claimIds[0] = p1;
        claimIds[1] = p3;
        vm.prank(host);
        escrow.claim(claimIds);
        _assertSolvency(cid1, cid2, 3);

        // Withdraw platform fees & remaining cid1 after grace
        vm.prank(admin);
        escrow.withdrawPlatformFee(treasury);
        _assertSolvency(cid1, cid2, 3);

        vm.warp(uint256(endsAt1) + SETTLE_GRACE_PERIOD);
        vm.prank(advertiser);
        escrow.withdrawRemaining(cid1);
        _assertSolvency(cid1, cid2, 3);
    }

    function _assertSolvency(uint256 cid1, uint256 cid2, uint256 maxPayoutId) internal view {
        (,, uint128 b1,,,) = escrow.campaigns(cid1);
        (,, uint128 b2,,,) = escrow.campaigns(cid2);
        uint256 pendingSum;
        for (uint256 id = 1; id <= maxPayoutId; ++id) {
            (,, uint128 amt,,, bool claimed) = escrow.payouts(id);
            if (!claimed) {
                pendingSum += amt;
            }
        }
        assertEq(
            usdc.balanceOf(address(escrow)),
            uint256(b1) + uint256(b2) + pendingSum + escrow.accumulatedPlatformFee()
        );
    }
}
