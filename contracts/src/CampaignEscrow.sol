// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IDeviceRegistry {
    function hostOf(address device) external view returns (address);
    function isDeviceActive(address device) external view returns (bool);
}

contract CampaignEscrow is AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant AGGREGATOR_ROLE = keccak256("AGGREGATOR_ROLE");
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");

    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant HOST_BPS = 8_000;
    uint256 public constant FEE_BPS = 2_000;

    IERC20 public immutable token;
    IDeviceRegistry public immutable deviceRegistry;
    uint64 public immutable CHALLENGE_WINDOW;
    uint64 public immutable SETTLE_GRACE_PERIOD;

    uint256 public nextCampaignId = 1;
    uint256 public nextPayoutId = 1;
    uint256 public accumulatedPlatformFee;

    struct Campaign {
        address advertiser;
        bytes32 mediaHash;
        uint128 budget;
        uint64 pricePerPlay;
        uint64 endsAt;
        bool active;
    }

    struct PendingPayout {
        address host;
        uint256 campaignId;
        uint128 amount;
        uint64 unlockAt;
        bool disputed;
        bool claimed;
    }

    mapping(uint256 => Campaign) public campaigns;
    mapping(uint256 => PendingPayout) public payouts;
    mapping(bytes32 => bool) public usedRoots;

    event CampaignCreated(
        uint256 indexed campaignId,
        address indexed advertiser,
        bytes32 mediaHash,
        uint128 budget,
        uint64 pricePerPlay,
        uint64 endsAt
    );
    event CampaignStatusUpdated(uint256 indexed campaignId, bool active);
    event Settled(
        uint256 indexed payoutId,
        uint256 indexed campaignId,
        address indexed device,
        address host,
        uint32 plays,
        uint128 hostAmount,
        uint128 feeAmount,
        bytes32 proofRoot,
        uint64 unlockAt
    );
    event Claimed(uint256 indexed payoutId, address indexed host, uint128 amount);
    event DisputeFlagged(uint256 indexed payoutId, bytes32 evidenceHash);
    event DisputeResolved(uint256 indexed payoutId, bool slashed, uint128 amount);
    event RemainingWithdrawn(uint256 indexed campaignId, address indexed advertiser, uint128 amount);
    event PlatformFeeWithdrawn(address indexed to, uint256 amount);

    error ZeroAddress();
    error InvalidDuration();
    error InvalidMediaHash();
    error InvalidBudgetOrPrice();
    error InvalidEndsAt();
    error ZeroPlays();
    error InvalidProofRoot();
    error ProofRootAlreadyUsed(bytes32 proofRoot);
    error CampaignNotFound(uint256 campaignId);
    error SettlementGracePeriodExpired(uint256 campaignId);
    error InsufficientCampaignBudget(uint256 campaignId);
    error DeviceNotActive(address device);
    error EmptyPayoutList();
    error PayoutNotFound(uint256 payoutId);
    error NotPayoutHost(uint256 payoutId, address caller);
    error PayoutAlreadyFinalized(uint256 payoutId);
    error PayoutIsDisputed(uint256 payoutId);
    error PayoutNotDisputed(uint256 payoutId);
    error PayoutStillLocked(uint256 payoutId, uint64 unlockAt);
    error ChallengeWindowExpired(uint256 payoutId);
    error InvalidEvidenceHash();
    error NotCampaignAdvertiser(uint256 campaignId, address caller);
    error GracePeriodNotElapsed(uint256 campaignId, uint64 withdrawableAt);
    error NothingToWithdraw(uint256 campaignId);
    error UnauthorizedCaller(address caller);

    constructor(
        address token_,
        address deviceRegistry_,
        address admin_,
        address aggregator_,
        uint64 challengeWindow_,
        uint64 settleGracePeriod_
    ) {
        if (
            token_ == address(0) ||
            deviceRegistry_ == address(0) ||
            admin_ == address(0) ||
            aggregator_ == address(0)
        ) revert ZeroAddress();
        if (challengeWindow_ == 0 || settleGracePeriod_ == 0) revert InvalidDuration();

        token = IERC20(token_);
        deviceRegistry = IDeviceRegistry(deviceRegistry_);
        CHALLENGE_WINDOW = challengeWindow_;
        SETTLE_GRACE_PERIOD = settleGracePeriod_;

        _grantRole(DEFAULT_ADMIN_ROLE, admin_);
        _grantRole(ADMIN_ROLE, admin_);
        _grantRole(AGGREGATOR_ROLE, aggregator_);
    }

    function createCampaign(
        bytes32 mediaHash,
        uint128 budget,
        uint64 pricePerPlay,
        uint64 endsAt
    ) external nonReentrant returns (uint256 id) {
        if (mediaHash == bytes32(0)) revert InvalidMediaHash();
        if (budget == 0 || pricePerPlay == 0 || budget < pricePerPlay) {
            revert InvalidBudgetOrPrice();
        }
        if (endsAt <= block.timestamp || endsAt > type(uint64).max - SETTLE_GRACE_PERIOD) {
            revert InvalidEndsAt();
        }

        id = nextCampaignId++;
        campaigns[id] = Campaign({
            advertiser: msg.sender,
            mediaHash: mediaHash,
            budget: budget,
            pricePerPlay: pricePerPlay,
            endsAt: endsAt,
            active: true
        });

        token.safeTransferFrom(msg.sender, address(this), budget);

        emit CampaignCreated(id, msg.sender, mediaHash, budget, pricePerPlay, endsAt);
    }

    function settle(
        uint256 campaignId,
        address device,
        uint32 plays,
        bytes32 proofRoot
    ) external onlyRole(AGGREGATOR_ROLE) returns (uint256 payoutId) {
        if (plays == 0) revert ZeroPlays();
        if (proofRoot == bytes32(0)) revert InvalidProofRoot();
        if (usedRoots[proofRoot]) revert ProofRootAlreadyUsed(proofRoot);

        Campaign storage c = campaigns[campaignId];
        if (c.advertiser == address(0)) revert CampaignNotFound(campaignId);
        if (block.timestamp >= uint256(c.endsAt) + uint256(SETTLE_GRACE_PERIOD)) {
            revert SettlementGracePeriodExpired(campaignId);
        }
        if (c.budget == 0) revert InsufficientCampaignBudget(campaignId);

        if (!deviceRegistry.isDeviceActive(device)) revert DeviceNotActive(device);
        address host = deviceRegistry.hostOf(device);
        if (host == address(0)) revert DeviceNotActive(device);

        uint128 hostAmount;
        uint128 feeAmount;
        {
            uint256 gross = uint256(plays) * uint256(c.pricePerPlay);
            if (gross > c.budget) {
                gross = c.budget;
            }

            uint256 hostShare = (gross * HOST_BPS) / BPS_DENOMINATOR;
            // casting to 'uint128' is safe because gross <= c.budget <= type(uint128).max
            // forge-lint: disable-next-line(unsafe-typecast)
            hostAmount = uint128(hostShare);
            // forge-lint: disable-next-line(unsafe-typecast)
            feeAmount = uint128(gross - hostShare);

            usedRoots[proofRoot] = true;
            // forge-lint: disable-next-line(unsafe-typecast)
            c.budget -= uint128(gross);
            accumulatedPlatformFee += feeAmount;
        }

        payoutId = nextPayoutId++;
        uint64 unlockAt = uint64(block.timestamp) + CHALLENGE_WINDOW;
        payouts[payoutId] = PendingPayout({
            host: host,
            campaignId: campaignId,
            amount: hostAmount,
            unlockAt: unlockAt,
            disputed: false,
            claimed: false
        });

        emit Settled(
            payoutId,
            campaignId,
            device,
            host,
            plays,
            hostAmount,
            feeAmount,
            proofRoot,
            unlockAt
        );
    }

    function claim(uint256[] calldata payoutIds) external nonReentrant {
        uint256 len = payoutIds.length;
        if (len == 0) revert EmptyPayoutList();

        uint256 totalAmount;
        for (uint256 i = 0; i < len; ) {
            uint256 payoutId = payoutIds[i];
            PendingPayout storage p = payouts[payoutId];
            if (p.host == address(0)) revert PayoutNotFound(payoutId);
            if (p.host != msg.sender) revert NotPayoutHost(payoutId, msg.sender);
            if (p.claimed) revert PayoutAlreadyFinalized(payoutId);
            if (p.disputed) revert PayoutIsDisputed(payoutId);
            if (block.timestamp < p.unlockAt) revert PayoutStillLocked(payoutId, p.unlockAt);

            p.claimed = true;
            totalAmount += p.amount;

            emit Claimed(payoutId, msg.sender, p.amount);
            unchecked {
                ++i;
            }
        }

        if (totalAmount > 0) {
            token.safeTransfer(msg.sender, totalAmount);
        }
    }

    function flagDispute(uint256 payoutId, bytes32 evidenceHash) external onlyRole(ADMIN_ROLE) {
        PendingPayout storage p = payouts[payoutId];
        if (p.host == address(0)) revert PayoutNotFound(payoutId);
        if (p.claimed) revert PayoutAlreadyFinalized(payoutId);
        if (p.disputed) revert PayoutIsDisputed(payoutId);
        if (block.timestamp >= p.unlockAt) revert ChallengeWindowExpired(payoutId);
        if (evidenceHash == bytes32(0)) revert InvalidEvidenceHash();

        p.disputed = true;
        emit DisputeFlagged(payoutId, evidenceHash);
    }

    function resolveDispute(uint256 payoutId, bool slash) external onlyRole(ADMIN_ROLE) {
        PendingPayout storage p = payouts[payoutId];
        if (p.host == address(0)) revert PayoutNotFound(payoutId);
        if (!p.disputed || p.claimed) revert PayoutNotDisputed(payoutId);

        if (slash) {
            p.claimed = true;
            // shortcut: MVP refunds host 80% only; add per-payout feeAmount tracking for production 100% refund
            campaigns[p.campaignId].budget += p.amount;
            emit DisputeResolved(payoutId, true, p.amount);
        } else {
            p.disputed = false;
            emit DisputeResolved(payoutId, false, 0);
        }
    }

    function withdrawRemaining(uint256 campaignId) external nonReentrant {
        Campaign storage c = campaigns[campaignId];
        if (c.advertiser == address(0)) revert CampaignNotFound(campaignId);
        if (c.advertiser != msg.sender) revert NotCampaignAdvertiser(campaignId, msg.sender);

        uint64 withdrawableAt = c.endsAt + SETTLE_GRACE_PERIOD;
        if (block.timestamp < withdrawableAt) {
            revert GracePeriodNotElapsed(campaignId, withdrawableAt);
        }

        uint128 remaining = c.budget;
        if (remaining == 0) revert NothingToWithdraw(campaignId);

        c.budget = 0;
        c.active = false;
        token.safeTransfer(msg.sender, remaining);

        emit RemainingWithdrawn(campaignId, msg.sender, remaining);
    }

    function withdrawPlatformFee(address to) external onlyRole(DEFAULT_ADMIN_ROLE) nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = accumulatedPlatformFee;
        if (amount == 0) revert NothingToWithdraw(0);

        accumulatedPlatformFee = 0;
        token.safeTransfer(to, amount);

        emit PlatformFeeWithdrawn(to, amount);
    }

    function setActive(uint256 campaignId, bool active) external {
        Campaign storage c = campaigns[campaignId];
        if (c.advertiser == address(0)) revert CampaignNotFound(campaignId);
        if (msg.sender != c.advertiser && !hasRole(ADMIN_ROLE, msg.sender)) {
            revert UnauthorizedCaller(msg.sender);
        }

        c.active = active;
        emit CampaignStatusUpdated(campaignId, active);
    }
}
