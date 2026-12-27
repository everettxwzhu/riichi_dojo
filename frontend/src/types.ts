export interface EngineInfo {
  id: string;
  name: string;
  kind: 'builtin' | 'mortal' | 'akochan' | 'mikiri' | 'pxr' | 'epsilon';
  available: boolean;
  description: string;
  supports_review: boolean;
  detail: string;
}

export interface MortalModelCatalogItem {
  key: string;
  engine_id: string;
  filename: string;
  name: string;
  style: string;
  repo: string;
  repo_file: string;
  size_hint: string;
  description: string;
  installed: boolean;
  available: boolean;
  file_size_mb: number | null;
  downloading: boolean;
  download_error: string;
}

export interface TileItem {
  tid: number;
  pai: string;
  is_red: boolean;
}

export interface DiscardItem {
  pai: string;
  tsumogiri: boolean;
  is_riichi: boolean;
  called: boolean;
}

export interface MeldItem {
  type: string;
  tiles: string[];
  called_tile: string | null;
  from_who: number | null;
  opened: boolean;
}

export interface LegalActionItem {
  index: number;
  type: string;
  label: string;
  tile: string | null;
  tile_id: number | null;
  consume_tiles: string[];
  mjai: Record<string, unknown>;
  action_key: string;
}

export interface SeatView {
  seat: number;
  name: string;
  engine_id: string;
  wind: string;
  score: number;
  is_oya: boolean;
  is_riichi: boolean;
  hand_count: number;
  hand: TileItem[];
  drawn_tile: TileItem | null;
  discards: DiscardItem[];
  melds: MeldItem[];
}

export interface WaitTile {
  tile: string;
  remaining: number;
  ron_has_yaku?: boolean;
  tsumo_has_yaku?: boolean;
  in_discards?: boolean;
}

export interface FuritenStatus {
  is_tenpai: boolean;
  is_furiten: boolean;
  discard_furiten: boolean;
  discard_furiten_tiles: string[];
  temp_furiten: boolean;
  temp_furiten_tile: string | null;
  temp_furiten_reason: '' | 'passed_ron' | 'no_yaku' | 'already_furiten';
  riichi_furiten: boolean;
  riichi_furiten_tile: string | null;
  furiten_label: string;
  furiten_detail: string;
  yaku_status: 'none' | 'ok' | 'katagari' | 'no_yaku_closed' | 'no_yaku_open';
  yaku_label: string;
  yaku_detail: string;
  no_yaku_wait_tiles: string[];
}

export interface DiscardHint {
  shanten: number;
  is_tenpai: boolean;
  waits: WaitTile[];
  ukeire_total: number;
  would_be_furiten?: boolean;
  furiten_tiles?: string[];
  yaku_status?: 'ok' | 'katagari' | 'no_yaku_closed' | 'no_yaku_open';
  no_yaku_tiles?: string[];
}

export interface CandidateAdvice {
  action_key: string;
  label: string;
  mjai: Record<string, unknown>;
  prob: number;
  q_value: number | null;
  ev: number | null;
  deal_in_prob: number | null;
  is_best: boolean;
}

export interface CoachAdvice {
  engine_id: string;
  engine_name: string;
  step_id: number;
  best_action_key: string;
  best_label: string;
  candidates: CandidateAdvice[];
  shanten: number;
  note: string;
  elapsed_ms: number;
}

export interface WinnerDetail {
  seat: number;
  name: string;
  is_oya: boolean;
  is_tsumo: boolean;
  from_seat: number;
  winning_tile: string;
  hand: string[];
  melds: MeldItem[];
  han: number;
  fu: number;
  points: number;
  base_points: number;
  tsumo_ko: number;
  tsumo_oya: number;
  score_text: string;
  tier_label: string;
  yaku: { name: string; han?: number; is_dora?: boolean; jp?: string }[];
  local_yaku?: {
    id: number;
    name: string;
    han_label: string;
    is_yakuman: boolean;
    description: string;
  }[];
  yakuman: boolean;
  dora_indicators: string[];
  ura_dora_indicators: string[];
  honba: number;
  riichi_sticks: number;
  is_riichi: boolean;
  round_wind: string;
  seat_wind: string;
}

export interface RoundSummary {
  kind: 'hora' | 'ryukyoku';
  reason: string;
  kyoku_label: string;
  honba?: number;
  kyotaku_total?: number;
  start_scores?: number[];
  riichi_spent?: number[];
  honba_deltas?: number[];
  deltas: number[];
  net_deltas?: number[];
  scores_after: number[];
  winners: WinnerDetail[];
  tenpai_seats: number[];
  all_hands: string[][];
  wall_hash?: string;
  shugi_summary?: ShugiSummary | null;
}

export interface ScoreTimelinePoint {
  label: string;
  full_label?: string;
  scores: number[];
  event?: string;
}

export interface GameSummary {
  game_id: string;
  replay_id: string;
  scores: number[];
  ranks: number[];
  names: string[];
  seat_engines: string[];
  score_timeline?: ScoreTimelinePoint[];
}

export interface TenhouToggles {
  auto_win: boolean;
  no_call: boolean;
  auto_tsumogiri: boolean;
}

export interface TableState {
  game_id: string;
  status: 'playing' | 'round_end' | 'game_end';
  mode: string;
  rule_preset?: string;
  wall_hash?: string;
  step_id: number;
  round_wind: string;
  kyoku_number: number;
  kyoku_label: string;
  honba: number;
  riichi_sticks: number;
  oya: number;
  remaining_tiles: number;
  dora_indicators: string[];
  dora_tiles: string[];
  human_seat: number;
  current_turn: number;
  coach_engine: string;
  coach_mode: 'off' | 'peek' | 'live';
  players: SeatView[];
  legal_actions: LegalActionItem[];
  discard_hints: Record<string, DiscardHint>;
  shanten: number;
  is_tenpai: boolean;
  waits: WaitTile[];
  furiten_status?: FuritenStatus | null;
  last_banner: { id?: number; seat: number; text: string; kind: string; step_id: number } | null;
  round_summary: RoundSummary | null;
  game_summary: GameSummary | null;
  coach_advice: CoachAdvice | null;
  tenhou_toggles: TenhouToggles;
  arcade_info?: ArcadeInfo | null;
  k_session_info?: TableKSessionInfo | null;
  league_info?: TableLeagueInfo | null;
}

export interface CodenameStyleOption {
  id: string;
  label: string;
  names: string[];
}

export const CODENAME_STYLE_OPTIONS: CodenameStyleOption[] = [
  { id: 'random', label: '每次随机（7 组风格）', names: [] },
  { id: 'spirit', label: '山海灵兽', names: ['青岚', '赤狐', '白羽', '玄鸦'] },
  { id: 'hanafuda', label: '和风花札', names: ['松鹤', '梅莺', '樱幕', '桐凤'] },
  { id: 'stars', label: '四象星宿', names: ['青龙', '朱雀', '白虎', '玄武'] },
  { id: 'wuxia', label: '武侠江湖', names: ['听雪', '斩风', '孤鸿', '落星'] },
  { id: 'cyber', label: '赛博霓虹', names: ['零号', '红莲', '银翼', '暗影'] },
  { id: 'scholar', label: '文人四雅', names: ['清风', '明月', '寒竹', '幽兰'] },
  { id: 'izakaya', label: '深夜雀馆', names: ['摸切侠', '立直狂', '副露王', '避四仙'] },
];

export interface GameConfig {
  mode: '4p-red-east' | '4p-red-half' | '4p-red-single';
  rule_preset?: 'tenhou' | 'mleague' | 'majsoul' | 'saikouisen' | 'jpml_a' | 'parlor_official';
  random_first_dealer?: boolean;
  human_seat: number;
  seat_engines: string[];
  coach_engine: string;
  coach_mode: 'off' | 'peek' | 'live';
  ai_delay_ms: number;
  codename_style?: string;
}

export interface ReplayMeta {
  replay_id: string;
  created_at: string;
  mode: string;
  human_seat: number;
  names: string[];
  seat_engines: string[];
  final_scores: number[];
  ranks: number[];
  event_count: number;
  kyoku_count: number;
}

export interface ReplayFrame {
  frame_index: number;
  event_index: number;
  kyoku_index: number;
  kyoku_label: string;
  turn_in_kyoku: number;
  round_wind: string;
  kyoku_number: number;
  honba: number;
  riichi_sticks: number;
  oya: number;
  remaining_tiles: number;
  dora_indicators: string[];
  dora_tiles: string[];
  current_turn: number;
  event: Record<string, unknown>;
  caption: string;
  players: SeatView[];
}

export interface ReplayData {
  replay_id: string;
  meta: ReplayMeta;
  kyokus: { kyoku_index: number; kyoku_label: string; frame_index: number }[];
  frames: ReplayFrame[];
}

export interface ReviewDecisionPoint {
  frame_index: number;
  kyoku_index: number;
  kyoku_label: string;
  turn_in_kyoku: number;
  player_id: number;
  actual_action_key: string;
  actual_label: string;
  actual_mjai: Record<string, unknown>;
  best_action_key: string;
  best_label: string;
  is_match: boolean;
  ev_diff: number;
  severity: 'good' | 'inaccuracy' | 'mistake' | 'blunder';
  candidates: CandidateAdvice[];
}

export interface ReviewReport {
  replay_id: string;
  engine_id: string;
  engine_name: string;
  player_id: number;
  total_decisions: number;
  matched_decisions: number;
  match_rate: number;
  mistakes_count: number;
  blunders_count: number;
  rating: number;
  decisions: ReviewDecisionPoint[];
  collected_mistakes?: { added: number; updated: number; total: number };
}

export interface DivergenceItem {
  frame_index: number;
  kyoku_index: number;
  kyoku_label: string;
  turn_in_kyoku: number;
  tag: string;
  disagreement_score: number;
  actual_action_key: string;
  actual_label: string;
  player_alignment: 'agree_a' | 'agree_b' | 'neither';
  engine_a_best_key: string;
  engine_a_best_label: string;
  engine_a_prob: number;
  engine_a_ev_diff: number;
  engine_a_candidates: CandidateAdvice[];
  engine_b_best_key: string;
  engine_b_best_label: string;
  engine_b_prob: number;
  engine_b_ev_diff: number;
  engine_b_candidates: CandidateAdvice[];
}

export interface DivergenceReport {
  replay_id: string;
  player_id: number;
  engine_a_id: string;
  engine_a_name: string;
  engine_b_id: string;
  engine_b_name: string;
  total_common_decisions: number;
  agreed_count: number;
  divergence_count: number;
  agreement_rate: number;
  report_a: ReviewReport;
  report_b: ReviewReport;
  divergences: DivergenceItem[];
}

export interface RdmpPacket {
  schema: string;
  summary: string;
  prompt_markdown: string;
  protocol_json: Record<string, unknown>;
}

export interface LlmProviderPreset {
  id: string;
  name: string;
  base_url: string;
  default_model: string;
  suggested_models: string[];
  requires_key: boolean;
  hint: string;
}

export interface LlmSettingsPublic {
  configured: boolean;
  provider: string;
  base_url: string;
  model: string;
  cached_models?: string[];
  temperature: number;
  has_api_key: boolean;
  api_key_masked: string;
  presets: LlmProviderPreset[];
}

export interface CallContextInfo {
  from_seat: number;
  from_name: string;
  rel_label: string;
  pai: string;
  pai_zh: string;
}

export interface NanikiruOption {
  action_key: string;
  type: string;
  pai?: string | null;
  label: string;
  mjai: Record<string, unknown>;
}

export interface TrainingSnapshot {
  mode?: string;
  mode_label?: string;
  focus?: 'general' | 'defense' | 'call';
  round_wind: string;
  kyoku_number: number;
  kyoku_label: string;
  honba: number;
  riichi_sticks: number;
  oya: number;
  remaining_tiles: number;
  dora_indicators: string[];
  dora_tiles: string[];
  turn_in_kyoku: number;
  actor_seat: number;
  players: SeatView[];
  call_context?: CallContextInfo;
  safety_hints?: Record<string, string>;
}

export interface NanikiruProblem {
  problem_id: string;
  engine_name: string;
  difficulty: string;
  stage?: string;
  focus?: 'general' | 'defense' | 'call';
  mode?: string;
  mode_label?: string;
  snapshot: TrainingSnapshot;
  options: NanikiruOption[];
}

export interface MistakeCard {
  card_id: string;
  source: 'replay' | 'training';
  source_label: string;
  replay_id: string | null;
  frame_index: number | null;
  mode: string;
  rule_preset: string;
  category: 'defense' | 'call' | 'riichi' | 'all_last' | 'efficiency' | string;
  category_label?: string;
  engine_id: string;
  engine_name: string;
  severity: 'blunder' | 'mistake' | 'inaccuracy';
  ev_diff: number;
  actual_action_key: string;
  actual_label: string;
  best_action_key: string;
  best_label: string;
  snapshot: TrainingSnapshot;
  options: NanikiruOption[];
  candidates: CandidateAdvice[];
  box: number;
  attempts: number;
  correct_streak: number;
  mastered: boolean;
  is_due?: boolean;
  created_at: string;
  last_reviewed_at: string | null;
  next_review_at: string;
}

export interface MistakeDeckResponse {
  stats: {
    total: number;
    due: number;
    mastered: number;
    by_category: Record<string, { total: number; due: number; mastered: number }>;
    categories: Record<string, { label: string; desc: string }>;
  };
  cards: MistakeCard[];
}

export interface MistakeAnswerGrade {
  card_id: string;
  is_match: boolean;
  severity: 'good' | 'inaccuracy' | 'mistake' | 'blunder';
  ev_diff: number;
  actual_action_key: string;
  actual_label: string;
  original_mistake_label: string;
  best_action_key: string;
  best_label: string;
  candidates: CandidateAdvice[];
  engine_name: string;
  box: number;
  correct_streak: number;
  mastered: boolean;
  next_review_at: string;
  rdmp: RdmpPacket;
}

export interface NanikiruGrade {
  problem_id: string;
  is_match: boolean;
  severity: 'good' | 'inaccuracy' | 'mistake' | 'blunder';
  ev_diff: number;
  actual_action_key: string;
  actual_label: string;
  best_action_key: string;
  best_label: string;
  candidates: CandidateAdvice[];
  engine_name: string;
  rdmp: RdmpPacket;
}

export interface ChinitsuProblem {
  problem_id: string;
  suit: string;
  suit_label: string;
  hand: string[];
  difficulty: string;
  candidate_tiles: string[];
}

export interface ChinitsuGrade {
  problem_id: string;
  correct: boolean;
  expected_waits: string[];
  missed: string[];
  extra: string[];
  wait_count: number;
}

export interface ScoreQuizProblem {
  problem_id: string;
  rule_preset: string;
  is_oya: boolean;
  is_tsumo: boolean;
  is_riichi: boolean;
  round_wind: string;
  seat_wind: string;
  honba: number;
  riichi_sticks: number;
  hand: string[];
  winning_tile: string;
  winning_tile_zh: string;
  melds: { type: string; tiles: string[]; opened: boolean }[];
  dora_indicators: string[];
  ura_dora_indicators: string[];
  answer: {
    han: number;
    fu: number;
    yakuman: boolean;
    base_points: number;
    tsumo_ko: number;
    tsumo_oya: number;
    score_text: string;
    yaku_items: { id: number; name: string; han: number; is_dora: boolean }[];
  };
}

export interface RankCatalogItem {
  id: string;
  platform: 'tenhou' | 'majsoul';
  order: number;
  name: string;
  room: string;
  init_pt: number;
  promo_pt: number;
  min_rate: number;
  hanchan_pt: number[];
}

export interface CareerGoalConfig {
  platform: 'tenhou' | 'majsoul';
  current_rank_id: string;
  target_rank_id: string;
  current_pt: number;
}

export interface GoalGapCheck {
  key: string;
  label: string;
  current: string;
  target: string;
  status: 'pass' | 'close' | 'gap' | 'nodata';
  gap_score: number;
  delta_text: string;
  drill_hint: string;
  drill_tab: string;
}

export interface CareerGoalReport {
  platform: 'tenhou' | 'majsoul';
  platform_label: string;
  current_rank: { id: string; name: string; room: string; init_pt: number; promo_pt: number; min_rate: number };
  target_rank: { id: string; name: string; room: string; min_rate: number };
  current_pt: number;
  promo_pt: number;
  remaining_pt: number;
  progress_pct: number;
  hanchan_pt_vector: number[];
  ev_pt_per_game: number | null;
  estimated_games_to_promote: number | null;
  stable_rank_estimate: string;
  passed_count: number;
  evaluated_count: number;
  gap_checks: GoalGapCheck[];
  action_plan: { title: string; detail: string; drill_tab: string }[];
}

export interface LinkedAccountSummary {
  id: string;
  platform: 'local' | 'majsoul' | 'tenhou';
  source_type: 'local' | 'amae_koromo' | 'majsoul_client' | 'screenshot_ocr' | 'nodocchi' | 'tenhou_mjlog' | 'manual';
  label: string;
  nickname: string;
  external_id: string;
  level_label: string;
  profile_url?: string;
  parsed_mjlog_count?: number;
  current_pt?: number | null;
  rate_4p?: number | null;
  enabled: boolean;
  last_synced_at: string;
  total_matches: number;
  total_kyokus: number;
  has_hand_stats: boolean;
  avg_rank: number;
  top_rate: number;
  last_avoid_rate: number;
  win_rate: number | null;
  deal_in_rate: number | null;
  riichi_rate: number | null;
  call_rate: number | null;
  room_counts?: Record<string, number> | null;
  played_modes?: string[] | null;
  manual_hand_overlay?: Record<string, number> | null;
}

export interface MajsoulSearchHit {
  account_id: number;
  nickname: string;
  level_id: number;
  level_label: string;
  rank_id: string;
  score: number;
  latest_time: string;
}

export interface CareerStats {
  scope: string;
  include_local: boolean;
  active_sources: string[];
  total_matches: number;
  hanchan_matches: number;
  east_matches: number;
  total_kyokus: number;
  rank_counts: number[];
  rank_rates: number[];
  rank_avg_scores: number[];
  avg_rank: number;
  top_rate: number;
  top2_rate: number;
  last_rate: number;
  last_avoid_rate: number;
  bust_rate: number;
  // Deep hand-level metrics
  win_rate: number;
  deal_in_rate: number;
  win_minus_dealin: number;
  tsumo_share: number;
  dama_win_share: number;
  mangan_plus_rate: number;
  avg_win_points: number;
  avg_deal_in_points: number;
  win_efficiency: number;
  dealin_loss_ev: number;
  net_point_efficiency: number;
  avg_kyoku_delta: number;
  avg_win_turn: number;
  // Riichi quality
  riichi_rate: number;
  riichi_win_rate: number;
  riichi_deal_in_rate: number;
  riichi_net_ev: number;
  first_riichi_rate: number;
  chase_riichi_rate: number;
  avg_riichi_turn: number;
  riichi_good_shape_rate: number;
  ippatsu_rate: number;
  uradora_rate: number;
  // Calling & draw & defense detail
  call_rate: number;
  call_win_rate: number;
  call_deal_in_rate: number;
  draw_rate: number;
  draw_tenpai_rate: number;
  deal_in_while_riichi_rate: number;
  deal_in_while_open_rate: number;
  deal_in_to_riichi_share: number;
  deal_in_to_call_share: number;
  be_tsumo_mangan_rate: number;
  playstyle: { archetype: string; tags: string[]; summary: string };
  advice: string[];
  goal: CareerGoalConfig;
  goal_report: CareerGoalReport;
  rank_catalogs: { tenhou: RankCatalogItem[]; majsoul: RankCatalogItem[] };
  accounts: LinkedAccountSummary[];
  rank_trend: { rank: number; score: number; label: string; source: string; room: string; time: string }[];
  recent_matches: {
    source: 'local' | 'majsoul' | 'tenhou';
    account_id?: string;
    account_label: string;
    replay_id?: string;
    match_id: string;
    external_url?: string;
    created_at: string;
    mode: string;
    room_label: string;
    rank: number;
    score: number;
    kyoku_count?: number;
  }[];
}

export interface ResumableGameInfo {
  game_id: string;
  mode: string;
  rule_preset: string;
  kyoku_label: string;
  honba: number;
  human_score: number;
  scores: number[];
  remaining_tiles: number;
  saved_at: string;
  player_names: string[];
  coach_mode: 'off' | 'peek' | 'live';
  is_live: boolean;
}

export interface ArcadeInfo {
  scenario_id: string;
  requested_id: string;
  title: string;
  subtitle: string;
  tier: 'double_yakuman' | 'yakuman' | 'high_yaku';
  tier_label: string;
  han_badge: string;
  points_hint: string;
  difficulty: 'easy' | 'normal' | 'hard';
  difficulty_label: string;
  goal_hint: string;
  tips: string;
  target_yaku: string[];
  perfect_yaku: string[];
  is_yakuman: boolean;
  allows_open: boolean;
  mystery: boolean;
  achieved_target: boolean;
  achieved_perfect: boolean;
  achieved_yaku?: string[];
  achieved_points?: number;
  achieved_tier?: string;
  newly_unlocked?: boolean;
}

export interface ArcadeTierMeta {
  id: 'double_yakuman' | 'yakuman' | 'high_yaku';
  label: string;
  subtitle: string;
}

export interface ArcadeDifficultyMeta {
  id: 'easy' | 'normal' | 'hard';
  label: string;
  subtitle: string;
  badge: string;
}

export interface ArcadeScenarioItem {
  id: string;
  title: string;
  subtitle: string;
  tier: 'double_yakuman' | 'yakuman' | 'high_yaku';
  han_badge: string;
  points_hint: string;
  goal_hint: string;
  tips: string;
  preview_tiles: string[];
  target_yaku: string[];
  perfect_yaku: string[];
  is_yakuman: boolean;
  allows_open: boolean;
  unlocked: boolean;
  perfect: boolean;
  arcade_wins: number;
  ranked_wins: number;
  best_points: number;
  best_yaku: string[];
  last_unlocked_at: string;
}

export interface ArcadeCatalogResponse {
  tiers: ArcadeTierMeta[];
  difficulties: ArcadeDifficultyMeta[];
  scenarios: ArcadeScenarioItem[];
  unlocked_count: number;
  total_count: number;
  yakuman_unlocked_count: number;
  yakuman_total_count: number;
  total_arcade_games: number;
}

export interface ShugiWinnerDetail {
  seat: number;
  name: string;
  is_tsumo: boolean;
  from_seat: number;
  ippatsu: number;
  aka: number;
  ura: number;
  yakuman_each: number;
  chips_each: number;
  chips_total: number;
  money_total: number;
  tags: string[];
}

export interface ShugiSummary {
  shugi_value: number;
  chip_deltas: number[];
  money_deltas: number[];
  details: ShugiWinnerDetail[];
}

export interface KRulesConfig {
  preset_id: string;
  rate_per_1000: number;
  shugi_value: number;
  shugi_open_aka: boolean;
  shugi_yakuman: boolean;
  uma: number[];
  start_score: number;
  return_score: number;
  rounding: '5_down_6_up' | 'exact';
  tobi_bonus_pt: number;
  table_fee_per_hanchan: number;
  top_fee: number;
  total_hanchans: number;
  mode: '4p-red-half' | '4p-red-east';
  rule_preset: 'tenhou' | 'majsoul' | 'mleague' | 'saikouisen' | 'jpml_a' | 'parlor_official';
  seat_engines?: string[];
  first_dealer_mode?: 'random' | 'rotate' | 'fixed_east';
  random_first_dealer?: boolean;
  codename_style?: string;
  opponent_tier: 'casual' | 'parlor' | 'strong';
  ai_delay_ms: number;
}

export interface KPresetItem {
  id: string;
  name: string;
  tag: string;
  summary: string;
  rules: KRulesConfig;
}

export interface KHanchanSeatLedger {
  seat: number;
  name: string;
  rank: number;
  score: number;
  raw_pt: number;
  oka_pt: number;
  uma_pt: number;
  tobi_pt: number;
  total_pt: number;
  score_money: number;
  shugi_chips: number;
  shugi_money: number;
  table_fee: number;
  net_money: number;
}

export interface KHanchanSettlement {
  hanchan_index: number;
  completed_at: string;
  scores: number[];
  ranks: number[];
  tobi_triggered: boolean;
  tobi_winner_seat: number | null;
  tobi_loser_seat: number | null;
  seats: KHanchanSeatLedger[];
  human_rank: number;
  human_score: number;
  human_total_pt: number;
  human_score_money: number;
  human_shugi_chips: number;
  human_shugi_money: number;
  human_table_fee: number;
  human_net_money: number;
}

export interface KAntiGamblingInsight {
  headline: string;
  avg_rank: number;
  per_hanchan_net: number;
  table_rake_total: number;
  proj_10_sessions_net: number;
  proj_10_sessions_fees: number;
  bullets: string[];
}

export interface KSessionRecord {
  session_id: string;
  created_at: string;
  finished_at: string;
  status: 'playing' | 'between_hanchans' | 'finished';
  rules: KRulesConfig;
  rules_label: string;
  player_names: string[];
  current_hanchan_index: number;
  current_game_id: string | null;
  live_shugi_chips: number[];
  hanchans: KHanchanSettlement[];
  cumulative_score_money: number;
  cumulative_shugi_chips: number;
  cumulative_shugi_money: number;
  cumulative_fees: number;
  cumulative_net_money: number;
  seat_cumulative_net: number[];
  insight: KAntiGamblingInsight | null;
}

export interface TableKSessionInfo {
  session_id: string;
  status: 'playing' | 'between_hanchans' | 'finished';
  rules: KRulesConfig;
  rules_label: string;
  current_hanchan_index: number;
  completed_hanchans: number;
  total_hanchans: number;
  live_shugi_chips: number[];
  live_shugi_money: number[];
  cumulative_score_money: number;
  cumulative_shugi_chips: number;
  cumulative_shugi_money: number;
  cumulative_fees: number;
  cumulative_net_money: number;
  seat_cumulative_net: number[];
  latest_hanchan: KHanchanSettlement | null;
  hanchans: KHanchanSettlement[];
  insight: KAntiGamblingInsight | null;
}

export interface KSessionOverviewResponse {
  presets: KPresetItem[];
  active_session: KSessionRecord | null;
  history: KSessionRecord[];
  lifetime: {
    total_sessions: number;
    total_hanchans: number;
    total_net_money: number;
    total_score_money: number;
    total_shugi_money: number;
    total_fees: number;
  };
}

export type LeagueRuleId =
  | 'mleague'
  | 'saikouisen'
  | 'jpml_a'
  | 'parlor_official'
  | 'tenhou'
  | 'majsoul';

export interface LeagueRulesetMeta {
  id: LeagueRuleId;
  name: string;
  short: string;
  start_score: number;
  return_score: number;
  akadora: boolean;
  ippatsu: boolean;
  uradora: boolean;
  kiriage_mangan: boolean;
  tobi: boolean;
  head_bump: boolean;
  uma_type: 'fixed' | 'jpml_float';
  uma: number[];
  uma_label: string;
  summary: string;
  tags: string[];
}

export interface LeagueModelOption {
  engine_id: string;
  family: 'mortal' | 'akochan' | 'mikiri' | 'pxr' | 'epsilon';
  name: string;
  style_tag: string;
  description: string;
}

export interface LeagueRosterPlayer {
  player_id: string;
  name: string;
  is_human: boolean;
  engine_id: string;
  engine_label: string;
  style_tag: string;
}

export interface LeagueStandingRow {
  player_id: string;
  name: string;
  is_human: boolean;
  engine_id: string;
  engine_label: string;
  style_tag: string;
  rank: number;
  prev_rank: number;
  rank_delta: number;
  games: number;
  total_pt: number;
  last_pt: number;
  ranks_count: number[];
  avg_rank: number;
  top_rate?: number;
  ren_tai_rate?: number;
  last_avoid_rate?: number;
  max_score: number;
  min_score?: number;
  score_sum?: number;
  avg_score?: number;
  best_round_pt?: number;
  recent_ranks?: number[];
  kyokus?: number;
  wins?: number;
  tsumo_wins?: number;
  dama_wins?: number;
  deal_ins?: number;
  riichis?: number;
  riichi_wins?: number;
  furo_kyokus?: number;
  win_points_sum?: number;
  deal_in_points_sum?: number;
  mangan_plus?: number;
  yakuman_count?: number;
  win_rate?: number;
  deal_in_rate?: number;
  win_minus_dealin?: number;
  tsumo_rate?: number;
  dama_rate?: number;
  riichi_rate?: number;
  riichi_win_rate?: number;
  furo_rate?: number;
  avg_win_score?: number;
  avg_deal_in_score?: number;
  pt_history: number[];
  in_finals?: boolean;
}

export interface LeagueTableResult {
  player_ids: string[];
  names: string[];
  engine_labels: string[];
  scores: number[];
  ranks: number[];
  pts: number[];
  score_timeline?: ScoreTimelinePoint[];
  steps?: number;
}

export interface LeagueRoundRecord {
  round_number: number;
  phase: 'regular' | 'finals';
  status: 'pending' | 'playing' | 'settling' | 'done';
  human_table: {
    table_index: number;
    player_ids: string[];
    status: string;
    result: LeagueTableResult | null;
    replay_id?: string;
  };
  npc_tables: {
    table_index: number;
    player_ids: string[];
    status: 'pending' | 'running' | 'done' | 'error';
    progress: string;
    progress_pct?: number;
    result: LeagueTableResult | null;
  }[];
  standings_after:
    | {
        player_id: string;
        name: string;
        rank: number;
        rank_delta: number;
        total_pt: number;
        last_pt: number;
      }[]
    | null;
}

export interface LeagueRecord {
  league_id: string;
  title: string;
  created_at: string;
  finished_at: string;
  status: 'regular' | 'finals' | 'finished';
  phase_label: string;
  config: {
    title: string;
    human_name: string;
    rule_preset: LeagueRuleId;
    mode: '4p-red-half' | '4p-red-east';
    num_players: 8 | 12 | 16;
    regular_rounds: number;
    has_finals: boolean;
    finals_rounds: number;
    finals_halve_pts: boolean;
    save_replays: boolean;
    ai_delay_ms: number;
  };
  rule_spec: LeagueRulesetMeta;
  roster: LeagueRosterPlayer[];
  current_round: number;
  completed_rounds: number;
  total_regular_rounds: number;
  current_game_id: string | null;
  rounds: LeagueRoundRecord[];
  standings: LeagueStandingRow[];
  champion: {
    player_id: string;
    name: string;
    engine_label: string;
    total_pt: number;
    is_human: boolean;
  } | null;
}

export interface TableLeagueInfo {
  league_id: string;
  title: string;
  status: 'regular' | 'finals' | 'finished';
  phase_label: string;
  rule_preset: LeagueRuleId;
  rule_name: string;
  rule_short: string;
  start_score?: number;
  return_score?: number;
  round_number: number;
  round_phase: 'regular' | 'finals';
  round_status: 'pending' | 'playing' | 'settling' | 'done';
  total_rounds: number;
  total_regular_rounds: number;
  kyoku_completed?: number;
  table_seats: {
    seat_index: number;
    player_id: string;
    name: string;
    is_human: boolean;
    engine_label: string;
    style_tag: string;
    rank: number;
    rank_delta: number;
    total_pt: number;
    last_pt: number;
    start_pt: number;
    game_delta_pt: number;
    game_pt: number;
    live_rank: number;
  }[];
  human_table_result: LeagueTableResult | null;
  npc_tables: {
    table_index: number;
    status: 'pending' | 'running' | 'done' | 'error';
    progress: string;
    progress_pct?: number;
    result: LeagueTableResult | null;
  }[];
  all_npc_done: boolean;
  top_standings: LeagueStandingRow[];
  all_standings: LeagueStandingRow[];
  human_standing: LeagueStandingRow | null;
  champion: LeagueRecord['champion'];
}

export interface LeagueOverviewResponse {
  rulesets: LeagueRulesetMeta[];
  model_options: LeagueModelOption[];
  mortal_personas: { key: string; name: string; tag: string; description: string }[];
  default_roster_8: LeagueRosterPlayer[];
  default_roster_12: LeagueRosterPlayer[];
  default_roster_16: LeagueRosterPlayer[];
  active_league: LeagueRecord | null;
  history: LeagueRecord[];
}
