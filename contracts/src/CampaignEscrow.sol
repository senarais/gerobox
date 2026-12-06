// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

interface IDeviceRegistry {
    function hostOf(address device) external view returns (address);
    function isDeviceActive(address device) external view returns (bool);
}

/// @notice Proof ledger for campaigns & settlements. Holds NO funds: money moves off-chain (Midtrans, IDR).
///         Amounts are whole Rupiah. Only the backend operator (AGGREGATOR_ROLE) and admins send txs;
///         `advertiser` / `host` are keyless, address-shaped account ids derived from the off-chain user id.
contract CampaignEscrow is AccessControl {
    bytes32 public constant AGGREGATOR_ROLE = keccak256("AGGREGATOR_ROLE");
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");

    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant HOST_BPS = 8_000;
    uint256 public constant FEE_BPS = 2_000;

    IDeviceRegistry public immutable deviceRegistry;
    uint64 public immutable CHALLENGE_WINDOW;
    uint64 public immutable SETTLE_GRACE_PERIOD;

    uint256 public nextCampaignId = 1;
    uint256 public nextPayoutId = 1;

    struct Campaign {
        address advertiser;
        bytes32 mediaHash;
        uint128 budget; // remaining paid budget (IDR)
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
        bool slashed;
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
        uint64 endsAt,
        bytes32 paymentRef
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
    event DisputeFlagged(uint256 indexed payoutId, bytes32 evidenceHash);
    event DisputeResolved(uint256 indexed payoutId, bool slashed, uint128 amount);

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
    error PayoutNotFound(uint256 payoutId);
    error PayoutAlreadyFinalized(uint256 payoutId);
    error PayoutIsDisputed(uint256 payoutId);
    error PayoutNotDisputed(uint256 payoutId);
    error ChallengeWindowExpired(uint256 payoutId);
    error InvalidEvidenceHash();
    error UnauthorizedCaller(address caller);

    constructor(
        address deviceRegistry_,
        address admin_,
        address aggregator_,
        uint64 challengeWindow_,
        uint64 settleGracePeriod_
    ) {
        if (deviceRegistry_ == address(0) || admin_ == address(0) || aggregator_ == address(0)) revert ZeroAddress();
        if (challengeWindow_ == 0 || settleGracePeriod_ == 0) revert InvalidDuration();

        deviceRegistry = IDeviceRegistry(deviceRegistry_);
        CHALLENGE_WINDOW = challengeWindow_;
        SETTLE_GRACE_PERIOD = settleGracePeriod_;

        _grantRole(DEFAULT_ADMIN_ROLE, admin_);
        _grantRole(ADMIN_ROLE, admin_);
        _grantRole(AGGREGATOR_ROLE, aggregator_);
    }

    modifier onlyOps() {
        if (!hasRole(AGGREGATOR_ROLE, msg.sender) && !hasRole(ADMIN_ROLE, msg.sender)) {
            revert UnauthorizedCaller(msg.sender);
        }
        _;
    }

    /// @param paymentRef keccak256 of the payment gateway order id that funded this budget.
    function createCampaign(
        address advertiser,
        bytes32 mediaHash,
        uint128 budget,
        uint64 pricePerPlay,
        uint64 endsAt,
        bytes32 paymentRef
    ) external onlyRole(AGGREGATOR_ROLE) returns (uint256 id) {
        if (advertiser == address(0)) revert ZeroAddress();
        if (mediaHash == bytes32(0)) revert InvalidMediaHash();
        if (budget == 0 || pricePerPlay == 0 || budget < pricePerPlay) revert InvalidBudgetOrPrice();
        if (endsAt <= block.timestamp || endsAt > type(uint64).max - SETTLE_GRACE_PERIOD) revert InvalidEndsAt();

        id = nextCampaignId++;
        campaigns[id] = Campaign({
            advertiser: advertiser,
            mediaHash: mediaHash,
            budget: budget,
            pricePerPlay: pricePerPlay,
            endsAt: endsAt,
            active: true
        });
        emit CampaignCreated(id, advertiser, mediaHash, budget, pricePerPlay, endsAt, paymentRef);
    }

    function settle(uint256 campaignId, address device, uint32 plays, bytes32 proofRoot)
        external
        onlyRole(AGGREGATOR_ROLE)
        returns (uint256 payoutId)
    {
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

        uint128 hostAmount;
        uint128 feeAmount;
        {
            // scoped to avoid stack-too-deep
            uint256 gross = uint256(plays) * uint256(c.pricePerPlay);
            if (gross > c.budget) gross = c.budget;
            uint256 hostShare = (gross * HOST_BPS) / BPS_DENOMINATOR;
            // safe: gross <= c.budget <= type(uint128).max
            // forge-lint: disable-next-line(unsafe-typecast)
            hostAmount = uint128(hostShare);
            // forge-lint: disable-next-line(unsafe-typecast)
            feeAmount = uint128(gross - hostShare);
            usedRoots[proofRoot] = true;
            // forge-lint: disable-next-line(unsafe-typecast)
            c.budget -= uint128(gross);
        }

        payoutId = nextPayoutId++;
        uint64 unlockAt = uint64(block.timestamp) + CHALLENGE_WINDOW;
        payouts[payoutId] = PendingPayout({
            host: host, campaignId: campaignId, amount: hostAmount, unlockAt: unlockAt, disputed: false, slashed: false
        });

        emit Settled(payoutId, campaignId, device, host, plays, hostAmount, feeAmount, proofRoot, unlockAt);
    }

    function flagDispute(uint256 payoutId, bytes32 evidenceHash) external onlyOps {
        PendingPayout storage p = payouts[payoutId];
        if (p.host == address(0)) revert PayoutNotFound(payoutId);
        if (p.slashed) revert PayoutAlreadyFinalized(payoutId);
        if (p.disputed) revert PayoutIsDisputed(payoutId);
        if (block.timestamp >= p.unlockAt) revert ChallengeWindowExpired(payoutId);
        if (evidenceHash == bytes32(0)) revert InvalidEvidenceHash();

        p.disputed = true;
        emit DisputeFlagged(payoutId, evidenceHash);
    }

    function resolveDispute(uint256 payoutId, bool slash) external onlyOps {
        PendingPayout storage p = payouts[payoutId];
        if (p.host == address(0)) revert PayoutNotFound(payoutId);
        if (!p.disputed || p.slashed) revert PayoutNotDisputed(payoutId);

        if (slash) {
            p.slashed = true;
            // shortcut: refunds host 80% only; track per-payout feeAmount for a 100% refund
            campaigns[p.campaignId].budget += p.amount;
            emit DisputeResolved(payoutId, true, p.amount);
        } else {
            p.disputed = false;
            emit DisputeResolved(payoutId, false, 0);
        }
    }

    function setActive(uint256 campaignId, bool active) external onlyOps {
        Campaign storage c = campaigns[campaignId];
        if (c.advertiser == address(0)) revert CampaignNotFound(campaignId);
        c.active = active;
        emit CampaignStatusUpdated(campaignId, active);
    }
}
