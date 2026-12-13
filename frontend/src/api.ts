import type {
  ArcadeCatalogResponse,
  ArcadeInfo,
  CareerStats,
  ChinitsuGrade,
  ChinitsuProblem,
  CoachAdvice,
  DivergenceReport,
  EngineInfo,
  GameConfig,
  KRulesConfig,
  KSessionOverviewResponse,
  KSessionRecord,
  LeagueOverviewResponse,
  LeagueRecord,
  LeagueRuleId,
  LlmSettingsPublic,
  MistakeAnswerGrade,
  MistakeDeckResponse,
  MortalModelCatalogItem,
  NanikiruGrade,
  NanikiruProblem,
  RdmpPacket,
  ReplayData,
  ReplayMeta,
  ResumableGameInfo,
  ReviewReport,
  ScoreQuizProblem,
  TableLeagueInfo,
  TableState,
  TenhouToggles,
} from './types';

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `请求失败 (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getEngines: () => jsonFetch<EngineInfo[]>('/api/engines'),
  getModelsCatalog: () => jsonFetch<MortalModelCatalogItem[]>('/api/models/catalog'),
  downloadModel: (key: string) =>
    jsonFetch<{ ok: boolean; downloading?: boolean; already_installed?: boolean }>(`/api/models/download/${encodeURIComponent(key)}`, {
      method: 'POST',
    }),

  createGame: (config: GameConfig) =>
    jsonFetch<{ game_id: string; state: TableState }>('/api/games', {
      method: 'POST',
      body: JSON.stringify(config),
    }),

  getResumableGame: () =>
    jsonFetch<{ resumable: ResumableGameInfo | null }>('/api/games/resumable'),

  resumeLastGame: () =>
    jsonFetch<{ game_id: string; state: TableState }>('/api/games/resume', { method: 'POST' }),

  discardResumableGame: () =>
    jsonFetch<{ ok: boolean }>('/api/games/resumable', { method: 'DELETE' }),

  sendAction: (gameId: string, actionIndex: number, stepId?: number) =>
    jsonFetch<TableState>(`/api/games/${gameId}/action`, {
      method: 'POST',
      body: JSON.stringify(stepId !== undefined ? { action_index: actionIndex, step_id: stepId } : { action_index: actionIndex }),
    }),

  nextRound: (gameId: string) =>
    jsonFetch<TableState>(`/api/games/${gameId}/next-round`, { method: 'POST' }),

  peekCoach: (gameId: string) =>
    jsonFetch<{ advice: CoachAdvice | null }>(`/api/games/${gameId}/coach/peek`, { method: 'POST' }),

  updateCoachSettings: (gameId: string, settings: { engine_id?: string; mode?: string }) =>
    jsonFetch<TableState>(`/api/games/${gameId}/coach/settings`, {
      method: 'POST',
      body: JSON.stringify(settings),
    }),

  updateToggles: (gameId: string, toggles: Partial<TenhouToggles>) =>
    jsonFetch<TableState>(`/api/games/${gameId}/toggles`, {
      method: 'POST',
      body: JSON.stringify(toggles),
    }),

  saveReplayNow: (gameId: string) =>
    jsonFetch<{ replay_id: string }>(`/api/games/${gameId}/save-replay`, { method: 'POST' }),

  getLiveLlmPacket: (gameId: string) =>
    jsonFetch<RdmpPacket>(`/api/games/${gameId}/llm-packet`),

  listReplays: () => jsonFetch<ReplayMeta[]>('/api/replays'),
  getReplay: (replayId: string) => jsonFetch<ReplayData>(`/api/replays/${replayId}`),
  deleteReplay: (replayId: string) =>
    jsonFetch<{ ok: boolean; replay_id: string }>(`/api/replays/${encodeURIComponent(replayId)}`, {
      method: 'DELETE',
    }),
  importReplay: (jsonl: string, name: string, humanSeat: number) =>
    jsonFetch<{ replay_id: string }>('/api/replays/import', {
      method: 'POST',
      body: JSON.stringify({ jsonl, name, human_seat: humanSeat }),
    }),
  analyzeReplay: (replayId: string, engineId: string, playerId: number, autoCollectMistakes = true) =>
    jsonFetch<ReviewReport>(`/api/replays/${encodeURIComponent(replayId)}/analyze`, {
      method: 'POST',
      body: JSON.stringify({
        engine_id: engineId,
        player_id: playerId,
        auto_collect_mistakes: autoCollectMistakes,
      }),
    }),
  compareReplayEngines: (replayId: string, engineA: string, engineB: string, playerId?: number) =>
    jsonFetch<DivergenceReport>(`/api/replays/${encodeURIComponent(replayId)}/compare`, {
      method: 'POST',
      body: JSON.stringify({ engine_a: engineA, engine_b: engineB, player_id: playerId }),
    }),
  getReplayLlmPacket: (
    replayId: string,
    payload: {
      frame_index: number;
      player_id: number;
      engine_id: string;
      engine_name?: string;
      candidates?: unknown[];
      actual_label?: string;
      actual_action_key?: string;
      severity?: string;
    },
  ) =>
    jsonFetch<RdmpPacket>(`/api/replays/${encodeURIComponent(replayId)}/llm-packet`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  takeoverReplay: (
    replayId: string,
    payload: {
      event_index: number;
      human_seat: number;
      coach_engine?: string;
      coach_mode?: string;
      opponent_engine?: string;
    },
  ) =>
    jsonFetch<{ game_id: string; state: TableState }>(
      `/api/replays/${encodeURIComponent(replayId)}/takeover`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  // Training Dojo, Mistake Deck & Direct LLM
  createNanikiru: (
    engineId: string,
    difficulty: string,
    stage = 'all',
    focus: 'general' | 'defense' | 'call' = 'general',
  ) =>
    jsonFetch<NanikiruProblem>('/api/training/nanikiru', {
      method: 'POST',
      body: JSON.stringify({ engine_id: engineId, difficulty, stage, focus }),
    }),
  getMistakes: (params?: { category?: string; only_due?: boolean; include_mastered?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.only_due !== undefined) qs.set('only_due', String(params.only_due));
    if (params?.include_mastered !== undefined) qs.set('include_mastered', String(params.include_mastered));
    const qstr = qs.toString();
    return jsonFetch<MistakeDeckResponse>(`/api/mistakes${qstr ? `?${qstr}` : ''}`);
  },
  collectMistakesFromReplay: (replayId: string, report: ReviewReport, frameIndices?: number[]) =>
    jsonFetch<{ added: number; updated: number; total: number }>('/api/mistakes/from-replay', {
      method: 'POST',
      body: JSON.stringify({ replay_id: replayId, report, frame_indices: frameIndices }),
    }),
  collectMistakeFromTraining: (payload: {
    problem_id: string;
    actual_action_key: string;
    actual_label: string;
    severity: string;
    ev_diff: number;
  }) =>
    jsonFetch<{ added: number; updated: number; total: number }>('/api/mistakes/from-training', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  answerMistake: (cardId: string, actionKey: string) =>
    jsonFetch<MistakeAnswerGrade>(`/api/mistakes/${encodeURIComponent(cardId)}/answer`, {
      method: 'POST',
      body: JSON.stringify({ action_key: actionKey }),
    }),
  resetMistake: (cardId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/mistakes/${encodeURIComponent(cardId)}/reset`, {
      method: 'POST',
    }),
  deleteMistake: (cardId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/mistakes/${encodeURIComponent(cardId)}`, {
      method: 'DELETE',
    }),
  getLlmSettings: () => jsonFetch<LlmSettingsPublic>('/api/llm/settings'),
  saveLlmSettings: (payload: {
    provider: string;
    base_url: string;
    model?: string;
    api_key?: string;
    clear_api_key?: boolean;
    temperature?: number;
    cached_models?: string[];
  }) =>
    jsonFetch<LlmSettingsPublic>('/api/llm/settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  fetchLlmModels: (payload?: { provider?: string; base_url?: string; api_key?: string }) =>
    jsonFetch<{ ok: boolean; models: string[]; error?: string }>('/api/llm/models', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  setActiveLlmModel: (model: string) =>
    jsonFetch<LlmSettingsPublic>('/api/llm/model', {
      method: 'PATCH',
      body: JSON.stringify({ model }),
    }),
  testLlmSettings: (model?: string) =>
    jsonFetch<{ ok: boolean; model?: string; reply?: string; error?: string }>('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify(model ? { model } : {}),
    }),
  answerNanikiru: (problemId: string, actionKey: string) =>
    jsonFetch<NanikiruGrade>(`/api/training/nanikiru/${encodeURIComponent(problemId)}/answer`, {
      method: 'POST',
      body: JSON.stringify({ action_key: actionKey }),
    }),
  createChinitsu: (difficulty: string) =>
    jsonFetch<ChinitsuProblem>('/api/training/chinitsu', {
      method: 'POST',
      body: JSON.stringify({ difficulty }),
    }),
  answerChinitsu: (problemId: string, selectedTiles: string[]) =>
    jsonFetch<ChinitsuGrade>(`/api/training/chinitsu/${encodeURIComponent(problemId)}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selected_tiles: selectedTiles }),
    }),
  createScoreQuiz: (rulePreset: string) =>
    jsonFetch<ScoreQuizProblem>('/api/training/score', {
      method: 'POST',
      body: JSON.stringify({ rule_preset: rulePreset }),
    }),
  getCareerStats: (params?: { scope?: string; include_local?: boolean; account_ids?: string[] }) => {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.include_local !== undefined) qs.set('include_local', String(params.include_local));
    if (params?.account_ids && params.account_ids.length > 0) qs.set('account_ids', params.account_ids.join(','));
    const qstr = qs.toString();
    return jsonFetch<CareerStats>(`/api/stats${qstr ? `?${qstr}` : ''}`);
  },
  updateCareerGoal: (goal: {
    platform: 'tenhou' | 'majsoul';
    current_rank_id: string;
    target_rank_id: string;
    current_pt: number;
  }) =>
    jsonFetch<{ goal: CareerStats['goal']; stats: CareerStats }>('/api/stats/goal', {
      method: 'PUT',
      body: JSON.stringify(goal),
    }),
  searchMajsoulPlayers: (q: string) =>
    jsonFetch<{ items: import('./types').MajsoulSearchHit[] }>(
      `/api/stats/majsoul/search?q=${encodeURIComponent(q)}`,
    ),
  bindMajsoulAccount: (payload: { account_id: number; nickname?: string; label?: string; modes?: string }) =>
    jsonFetch<{ account: Record<string, unknown> }>('/api/stats/accounts/majsoul', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  bindTenhouAccount: (payload: {
    tenhou_name: string;
    label?: string;
    min_level?: number;
    play_length?: number;
    manual_hand_overlay?: Record<string, number>;
  }) =>
    jsonFetch<{ account: Record<string, unknown> }>('/api/stats/accounts/tenhou', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncTenhouLogs: (payload: { tenhou_name: string; log_urls: string[] | string; label?: string }) =>
    jsonFetch<{ account: Record<string, unknown> }>('/api/stats/accounts/tenhou-logs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadTenhouMjlogFiles: (payload: {
    tenhou_name: string;
    xml_files: { filename: string; content: string }[];
    label?: string;
  }) =>
    jsonFetch<{ account: Record<string, unknown> }>('/api/stats/accounts/tenhou-mjlog-files', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncMajsoulClientJson: (payload: Record<string, unknown>) =>
    jsonFetch<{ account: Record<string, unknown> }>('/api/stats/accounts/majsoul-client-sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  ocrStatsScreenshots: (images: string[], platformHint = 'majsoul') =>
    jsonFetch<{ parsed: Record<string, unknown> }>('/api/stats/ocr-screenshot', {
      method: 'POST',
      body: JSON.stringify({ images, platform_hint: platformHint }),
    }),
  importTenhouReplay: (url: string, playerName?: string) =>
    jsonFetch<{ replay_id: string; meta: Record<string, unknown> }>('/api/replays/import-tenhou', {
      method: 'POST',
      body: JSON.stringify({ url, player_name: playerName }),
    }),
  saveManualAccount: (payload: Record<string, unknown>) =>
    jsonFetch<{ account: Record<string, unknown> }>('/api/stats/accounts/manual', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncAccount: (accountId: string) =>
    jsonFetch<{ account: Record<string, unknown> }>(
      `/api/stats/accounts/${encodeURIComponent(accountId)}/sync`,
      { method: 'POST' },
    ),
  syncAllAccounts: () =>
    jsonFetch<{ updated: string[]; errors: { id: string; label: string; error: string }[] }>(
      '/api/stats/accounts/sync-all',
      { method: 'POST' },
    ),
  patchAccount: (
    accountId: string,
    patch: { enabled?: boolean; label?: string; manual_hand_overlay?: Record<string, number> },
  ) =>
    jsonFetch<{ account: Record<string, unknown> }>(
      `/api/stats/accounts/${encodeURIComponent(accountId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),
  deleteAccount: (accountId: string) =>
    jsonFetch<{ deleted: boolean }>(`/api/stats/accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    }),

  // Yaku & Yakuman Arcade Playground
  getArcadeScenarios: () => jsonFetch<ArcadeCatalogResponse>('/api/arcade/scenarios'),
  startArcadeGame: (payload: {
    scenario_id: string;
    difficulty?: 'easy' | 'normal' | 'hard';
    ai_delay_ms?: number;
  }) =>
    jsonFetch<{ game_id: string; arcade_info: ArcadeInfo; state: TableState }>('/api/arcade/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Virtual Parlor K-Rate Session
  getKSessionState: () => jsonFetch<KSessionOverviewResponse>('/api/k-session/state'),
  startKSession: (rules: KRulesConfig) =>
    jsonFetch<{ session: KSessionRecord; game_id: string; state: TableState }>('/api/k-session/start', {
      method: 'POST',
      body: JSON.stringify(rules),
    }),
  nextKHanchan: (sessionId: string) =>
    jsonFetch<{ session: KSessionRecord; game_id: string; state: TableState }>(
      `/api/k-session/${encodeURIComponent(sessionId)}/next-hanchan`,
      { method: 'POST' },
    ),
  finishKSession: (sessionId: string) =>
    jsonFetch<{ session: KSessionRecord }>(
      `/api/k-session/${encodeURIComponent(sessionId)}/finish`,
      { method: 'POST' },
    ),
  deleteKSessionHistory: (sessionId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/k-session/history/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),

  // Pro Mahjong League
  getLeagueState: () => jsonFetch<LeagueOverviewResponse>('/api/league/state'),
  createLeague: (payload: {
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
    custom_npcs?: { player_id?: string; name: string; engine_id: string }[];
  }) =>
    jsonFetch<{ league: LeagueRecord }>('/api/league/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  startLeagueRound: (leagueId: string) =>
    jsonFetch<{ league: LeagueRecord; game_id: string; state: TableState }>(
      `/api/league/${encodeURIComponent(leagueId)}/start-round`,
      { method: 'POST' },
    ),
  getLeagueRoundStatus: (leagueId: string, roundNumber: number) =>
    jsonFetch<{ league_info: TableLeagueInfo }>(
      `/api/league/${encodeURIComponent(leagueId)}/round-status/${roundNumber}`,
    ),
  simLeagueFinalsRound: (leagueId: string, roundNumber: number) =>
    jsonFetch<{ league: LeagueRecord }>(
      `/api/league/${encodeURIComponent(leagueId)}/sim-finals-round/${roundNumber}`,
      { method: 'POST' },
    ),
  resetLeagueToRound: (leagueId: string, roundNumber: number) =>
    jsonFetch<{ league: LeagueRecord }>(
      `/api/league/${encodeURIComponent(leagueId)}/reset-to-round`,
      {
        method: 'POST',
        body: JSON.stringify({ round_number: roundNumber }),
      },
    ),
  finishLeagueEarly: (leagueId: string) =>
    jsonFetch<{ league: LeagueRecord | null }>(
      `/api/league/${encodeURIComponent(leagueId)}/finish`,
      { method: 'POST' },
    ),
  deleteLeagueHistory: (leagueId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/league/history/${encodeURIComponent(leagueId)}`, {
      method: 'DELETE',
    }),
};

export function gameWsUrl(gameId: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/games/${gameId}`;
}

export const WIND_ZH: Record<string, string> = {
  E: '东',
  S: '南',
  W: '西',
  N: '北',
};

export const TILE_ZH: Record<string, string> = {
  '1m': '1万', '2m': '2万', '3m': '3万', '4m': '4万', '5m': '5万', '5mr': '赤5万', '6m': '6万', '7m': '7万', '8m': '8万', '9m': '9万',
  '1p': '1筒', '2p': '2筒', '3p': '3筒', '4p': '4筒', '5p': '5筒', '5pr': '赤5筒', '6p': '6筒', '7p': '7筒', '8p': '8筒', '9p': '9筒',
  '1s': '1索', '2s': '2索', '3s': '3索', '4s': '4索', '5s': '5索', '5sr': '赤5索', '6s': '6索', '7s': '7索', '8s': '8索', '9s': '9索',
  E: '东', S: '南', W: '西', N: '北', P: '白', F: '发', C: '中',
};
