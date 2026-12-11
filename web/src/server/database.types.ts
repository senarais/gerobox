// Dihasilkan dari Supabase MCP `generate_typescript_types` (project gerobox), diringkas dengan helper `Table`.
// Generate ulang setiap kali ada migration baru di supabase/migrations.
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Enums_ = {
  AdFormat: 'FULLSCREEN' | 'LBAR';
  CampaignStatus: 'ACTIVE' | 'PAUSED' | 'ENDED' | 'REJECTED';
  DeviceStatus: 'UNPAIRED' | 'ACTIVE' | 'PAUSED' | 'SUSPENDED';
  MediaType: 'VIDEO' | 'IMAGE';
  PlayLogStatus: 'VALID' | 'REJECTED';
  RejectReason:
    | 'INVALID_SIGNATURE'
    | 'DEVICE_INACTIVE'
    | 'HDMI_DISCONNECTED'
    | 'OUTSIDE_OPERATING_HOURS'
    | 'OUTSIDE_CAMPAIGN_SLOT'
    | 'MEDIA_HASH_MISMATCH'
    | 'INVALID_SEQ_REPLAY'
    | 'RATE_LIMIT_EXCEEDED'
    | 'ANOMALY_BSSID_EDID';
  SlotTier: 'REGULAR' | 'PRIME';
  VenueCategory: 'COFFEESHOP' | 'WARKOP' | 'BARBERSHOP' | 'KLINIK' | 'OTHER';
};

type DevicesRow = {
  address: string;
  anomaly_flag: boolean;
  app_version: string | null;
  cache_bytes: number;
  category: Enums_['VenueCategory'];
  close_hour: number;
  created_at: string;
  edid_hash: string | null;
  edid_label: string | null;
  formatted_address: string | null;
  google_maps_uri: string | null;
  google_place_id: string | null;
  host_address: string | null;
  last_challenge_at: string | null;
  last_hdmi_state: boolean;
  last_heartbeat_at: string | null;
  last_hpd_raw: string | null;
  last_played_at: number;
  last_seq: number;
  lat: number | null;
  lng: number | null;
  location_label: string;
  max_slots_per_hour: number;
  name: string;
  open_hour: number;
  pairing_code: string | null;
  pairing_initiated_at: string | null;
  pairing_signature: string | null;
  pending_host_address: string | null;
  place_opening_hours: string[];
  place_photo_names: string[];
  place_rating: number | null;
  place_synced_at: string | null;
  place_user_ratings_total: number | null;
  prime_hours: number[] | null;
  prime_price: number;
  registered_at: string | null;
  registered_onchain: boolean;
  regular_price: number;
  status: Enums_['DeviceStatus'];
  timezone: string;
  updated_at: string;
  wifi_bssid_hash: string | null;
  wifi_ssid: string | null;
};

type CampaignsRow = {
  advertiser: string;
  budget: number;
  created_at: string;
  duration_sec: number;
  ends_at: string;
  format: Enums_['AdFormat'];
  id: number;
  media_cid: string;
  media_hash: string;
  media_type: Enums_['MediaType'];
  media_url: string;
  moderation_reason: string | null;
  price_per_play: number;
  slot_end_hour: number;
  slot_start_hour: number;
  slot_tier: Enums_['SlotTier'];
  slots_per_hour: number;
  spent_amount: number;
  status: Enums_['CampaignStatus'];
  title: string;
  tx_hash: string | null;
  updated_at: string;
};

type CampaignDevicesRow = { campaign_id: number; created_at: string; device_address: string; first_play_captured: boolean };

type PlayLogsRow = {
  campaign_id: number;
  created_at: string;
  device_address: string;
  duration_sec: number;
  edid_hash: string;
  hdmi_connected: boolean;
  id: number;
  media_hash: string;
  pinned_root: string | null;
  played_at: number;
  reject_reason: Enums_['RejectReason'] | null;
  screenshot_hash: string;
  screenshot_url: string | null;
  seq: number;
  settlement_id: number | null;
  signature: string;
  status: Enums_['PlayLogStatus'];
  wifi_bssid_hash: string;
};

type ScreenshotsRow = {
  campaign_id: number;
  captured_at: string;
  device_address: string;
  id: number;
  nonce: string | null;
  sha256: string;
  size_bytes: number;
  storage_key: string;
  url: string;
  vision_checked_at: string | null;
  vision_reason: string | null;
  vision_verdict: 'PASS' | 'FAIL' | 'UNSURE' | 'SKIPPED' | null;
};

type SettlementsRow = {
  campaign_id: number;
  claimed: boolean;
  claimed_tx_hash: string | null;
  created_at: string;
  device_address: string;
  dispute_evidence_hash: string | null;
  dispute_reason: string | null;
  disputed: boolean;
  fee_amount: number;
  gross_amount: number;
  host_address: string;
  host_amount: number;
  id: number;
  payout_id_onchain: number;
  plays: number;
  proof_root: string;
  slashed: boolean;
  tx_hash: string;
  unlock_at: string;
  updated_at: string;
};

type PaymentsRow = {
  account_id: string;
  campaign_id: number | null;
  created_at: string;
  draft: Json;
  email: string;
  error: string | null;
  gross_idr: number;
  midtrans_status: string | null;
  order_id: string;
  status: string;
  tx_hash: string | null;
  updated_at: string;
};
type WithdrawalsRow = {
  account_holder: string;
  account_id: string;
  account_number: string;
  amount_idr: number;
  bank_name: string;
  created_at: string;
  email: string;
  id: number;
  note: string | null;
  processed_at: string | null;
  status: string;
};
type CaptureChallengesRow = { campaign_id: number; created_at: string; device_address: string; expires_at: string; nonce: string; used: boolean };
type SyncCursorsRow = { contract_name: string; last_synced_block: number; updated_at: string };
type LeasesRow = { name: string; expires_at: string };

type FK<N extends string, C extends string, T extends string, RC extends string> = {
  foreignKeyName: N;
  columns: [C];
  isOneToOne: false;
  referencedRelation: T;
  referencedColumns: [RC];
};
type Table<R, Req extends keyof R, Rels extends unknown[] = []> = {
  Row: R;
  Insert: Partial<R> & Pick<R, Req>;
  Update: Partial<R>;
  Relationships: Rels;
};

export type Database = {
  __InternalSupabase: { PostgrestVersion: '17.1' };
  public: {
    Tables: {
      campaign_devices: Table<
        CampaignDevicesRow,
        'campaign_id' | 'device_address',
        [
          FK<'campaign_devices_campaign_id_fkey', 'campaign_id', 'campaigns', 'id'>,
          FK<'campaign_devices_device_address_fkey', 'device_address', 'devices', 'address'>,
        ]
      >;
      campaigns: Table<
        CampaignsRow,
        'advertiser' | 'budget' | 'ends_at' | 'id' | 'media_cid' | 'media_hash' | 'media_url' | 'price_per_play' | 'slot_end_hour' | 'slot_start_hour'
      >;
      capture_challenges: Table<
        CaptureChallengesRow,
        'campaign_id' | 'device_address' | 'expires_at' | 'nonce',
        [
          FK<'capture_challenges_campaign_id_fkey', 'campaign_id', 'campaigns', 'id'>,
          FK<'capture_challenges_device_address_fkey', 'device_address', 'devices', 'address'>,
        ]
      >;
      devices: Table<DevicesRow, 'address'>;
      leases: Table<LeasesRow, 'name' | 'expires_at'>;
      payments: Table<PaymentsRow, 'account_id' | 'draft' | 'email' | 'gross_idr' | 'order_id'>;
      play_logs: Table<
        PlayLogsRow,
        | 'campaign_id'
        | 'device_address'
        | 'duration_sec'
        | 'edid_hash'
        | 'hdmi_connected'
        | 'media_hash'
        | 'played_at'
        | 'screenshot_hash'
        | 'seq'
        | 'signature'
        | 'status'
        | 'wifi_bssid_hash',
        [
          FK<'play_logs_campaign_id_fkey', 'campaign_id', 'campaigns', 'id'>,
          FK<'play_logs_device_address_fkey', 'device_address', 'devices', 'address'>,
          FK<'play_logs_settlement_id_fkey', 'settlement_id', 'settlements', 'id'>,
        ]
      >;
      screenshots: Table<
        ScreenshotsRow,
        'campaign_id' | 'device_address' | 'sha256' | 'size_bytes' | 'storage_key' | 'url',
        [
          FK<'screenshots_campaign_id_fkey', 'campaign_id', 'campaigns', 'id'>,
          FK<'screenshots_device_address_fkey', 'device_address', 'devices', 'address'>,
        ]
      >;
      settlements: Table<
        SettlementsRow,
        | 'campaign_id'
        | 'device_address'
        | 'fee_amount'
        | 'gross_amount'
        | 'host_address'
        | 'host_amount'
        | 'payout_id_onchain'
        | 'plays'
        | 'proof_root'
        | 'tx_hash'
        | 'unlock_at',
        [
          FK<'settlements_campaign_id_fkey', 'campaign_id', 'campaigns', 'id'>,
          FK<'settlements_device_address_fkey', 'device_address', 'devices', 'address'>,
        ]
      >;
      sync_cursors: Table<SyncCursorsRow, 'contract_name'>;
      withdrawals: Table<WithdrawalsRow, 'account_holder' | 'account_id' | 'account_number' | 'amount_idr' | 'bank_name' | 'email'>;
    };
    Views: { [_ in never]: never };
    Functions: {
      acquire_lease: { Args: { p_name: string; p_ttl_sec: number }; Returns: boolean };
      advance_sync_cursor: { Args: { p_block: number; p_name: string }; Returns: undefined };
      campaign_hourly: {
        Args: { p_id: number };
        Returns: { device_address: string; hour: number; last_played_at: number | null; rejected_plays: number; valid_plays: number }[];
      };
      campaign_play_counts: { Args: { p_ids: number[] }; Returns: { campaign_id: string; rejected_plays: number; valid_plays: number }[] };
      host_balance: { Args: { p_account: string }; Returns: { available: number; earned: number; pending: number; withdrawn: number }[] };
      public_stats: { Args: { p_online_sec: number }; Returns: Json };
      record_play_log: {
        Args: { p: Json; p_demo: boolean; p_reason: string | null; p_server_now: number; p_signature: string };
        Returns: string | null;
      };
      record_settlement: { Args: { p_log_ids: number[]; s: Json }; Returns: Json };
      register_campaign: { Args: { c: Json; p_devices: string[] }; Returns: undefined };
      release_lease: { Args: { p_name: string }; Returns: undefined };
      request_withdrawal: { Args: { w: Json }; Returns: WithdrawalsRow };
      unsettled_groups: {
        Args: { p_campaign_id?: number; p_device?: string };
        Returns: { campaign_id: string; device_address: string; price_per_play: string; unsettled_plays: number; venue_name: string }[];
      };
    };
    Enums: Enums_;
    CompositeTypes: { [_ in never]: never };
  };
};

export type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];
export type Enums<T extends keyof Enums_> = Enums_[T];
