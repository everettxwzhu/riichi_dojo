import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Bot,
  Brain,
  Calculator,
  Coins,
  Cpu,
  HelpCircle,
  History,
  Home,
  RotateCcw,
  Sparkles,
  Target,
  Trophy,
} from 'lucide-react';
import { api, gameWsUrl } from './api';
import { CoachPanel } from './components/CoachPanel';
import { KParlorPage } from './components/KParlorPage';
import { LeaguePage } from './components/LeaguePage';
import { LlmSettingsModal } from './components/LlmSettingsModal';
import { LlmShareModal } from './components/LlmShareModal';
import { LobbyPage, type StartMatchOptions } from './components/LobbyPage';
import { MahjongTable } from './components/MahjongTable';
import { ModelManagerModal } from './components/ModelManagerModal';
import { ReviewWorkspace } from './components/ReviewWorkspace';
import { StatsPanel } from './components/StatsPanel';
import { TrainingDojo } from './components/TrainingDojo';
import { YakuArcadePage } from './components/YakuArcadePage';
import type { CoachAdvice, EngineInfo, GameConfig, KRulesConfig, RdmpPacket, TableState, TenhouToggles } from './types';

export default function App() {
  const [view, setView] = useState<
    'lobby' | 'league' | 'arcade' | 'parlor' | 'play' | 'training' | 'review' | 'stats'
  >('lobby');
  const [engines, setEngines] = useState<EngineInfo[]>([]);
  const [gameState, setGameState] = useState<TableState | null>(null);
  const [lastConfig, setLastConfig] = useState<GameConfig | null>(null);
  const [lastArcadeReq, setLastArcadeReq] = useState<{
    scenarioId: string;
    difficulty: 'easy' | 'normal' | 'hard';
    aiDelayMs: number;
  } | null>(null);
  const [activeKSessionId, setActiveKSessionId] = useState<string | null>(null);
  const [activeLeagueId, setActiveLeagueId] = useState<string | null>(null);
  const [showHelpers, setShowHelpers] = useState(false);
  const [showCoachDrawer, setShowCoachDrawer] = useState(false);
  const [scoreQuizEnabled, setScoreQuizEnabled] = useState(true);
  const [arcadeScoreQuiz, setArcadeScoreQuiz] = useState(false);
  const [peekedAdvice, setPeekedAdvice] = useState<CoachAdvice | null>(null);
  const [peeking, setPeeking] = useState(false);
  const [liveLlmPacket, setLiveLlmPacket] = useState<RdmpPacket | null>(null);
  const [exportingLiveLlm, setExportingLiveLlm] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const [showLlmSettings, setShowLlmSettings] = useState(false);
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [llmModelName, setLlmModelName] = useState('');
  const [reviewReplayId, setReviewReplayId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const wsRef = useRef<WebSocket | null>(null);

  const loadEngines = useCallback(async () => {
    try {
      const list = await api.getEngines();
      setEngines(list);
      return list;
    } catch (e) {
      setErrorMsg(`无法连接本地服务：${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  }, []);

  useEffect(() => {
    loadEngines();
    api
      .getLlmSettings()
      .then((s) => {
        setLlmConfigured(s.configured);
        setLlmModelName(s.model || '');
      })
      .catch(() => {});
    return () => {
      wsRef.current?.close();
    };
  }, [loadEngines]);

  useEffect(() => {
    setPeekedAdvice(null);
  }, [gameState?.game_id, gameState?.step_id]);

  const applyGameState = useCallback((next: TableState) => {
    setGameState((prev) => {
      if (!prev || prev.game_id !== next.game_id) return next;
      if (next.step_id < prev.step_id) return prev;
      if (
        next.step_id === prev.step_id &&
        next.status === prev.status &&
        next.coach_mode === prev.coach_mode &&
        next.coach_engine === prev.coach_engine &&
        !next.coach_advice &&
        prev.coach_advice
      ) {
        return { ...next, coach_advice: prev.coach_advice };
      }
      return next;
    });
  }, []);

  const connectGameWs = useCallback((gameId: string) => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    const ws = new WebSocket(gameWsUrl(gameId));
    wsRef.current = ws;

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'state') {
          applyGameState(msg.state as TableState);
        } else if (msg.type === 'coach') {
          setPeekedAdvice(msg.advice);
          setPeeking(false);
        }
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
    ws.onerror = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [applyGameState]);

  const handleStartMatch = useCallback(
    async ({ config, showHelpers: helpers, showCoachDrawer: drawer }: StartMatchOptions) => {
      setErrorMsg('');
      setLastConfig(config);
      setLastArcadeReq(null);
      setActiveKSessionId(null);
      setActiveLeagueId(null);
      setShowHelpers(helpers);
      setShowCoachDrawer(drawer);
      setView('play');
      setGameState(null);
      try {
        const res = await api.createGame(config);
        setGameState(res.state);
        setPeekedAdvice(null);
        connectGameWs(res.game_id);
      } catch (e) {
        setErrorMsg(`开局失败：${e instanceof Error ? e.message : String(e)}`);
        setView('lobby');
      }
    },
    [connectGameWs],
  );

  const handleStartArcade = useCallback(
    async (scenarioId: string, difficulty: 'easy' | 'normal' | 'hard', aiDelayMs: number) => {
      setErrorMsg('');
      setLastArcadeReq({ scenarioId, difficulty, aiDelayMs });
      setActiveKSessionId(null);
      setActiveLeagueId(null);
      setShowHelpers(true);
      setShowCoachDrawer(false);
      setView('play');
      setGameState(null);
      try {
        const res = await api.startArcadeGame({
          scenario_id: scenarioId,
          difficulty,
          ai_delay_ms: aiDelayMs,
        });
        setGameState(res.state);
        setPeekedAdvice(null);
        connectGameWs(res.game_id);
      } catch (e) {
        setErrorMsg(`启动役满体验剧本失败：${e instanceof Error ? e.message : String(e)}`);
        setView('arcade');
      }
    },
    [connectGameWs],
  );

  const handleStartKSession = useCallback(
    async (rules: KRulesConfig) => {
      setErrorMsg('');
      setLastArcadeReq(null);
      setActiveLeagueId(null);
      setShowHelpers(false);
      setShowCoachDrawer(false);
      setView('play');
      setGameState(null);
      try {
        const res = await api.startKSession(rules);
        setActiveKSessionId(res.session.session_id);
        setGameState(res.state);
        setPeekedAdvice(null);
        connectGameWs(res.game_id);
      } catch (e) {
        setErrorMsg(`开启模拟打K场次失败：${e instanceof Error ? e.message : String(e)}`);
        setView('parlor');
      }
    },
    [connectGameWs],
  );

  const handleContinueKSession = useCallback(
    async (sessionId: string) => {
      setErrorMsg('');
      setLastArcadeReq(null);
      setActiveLeagueId(null);
      setShowHelpers(false);
      setShowCoachDrawer(false);
      setView('play');
      setGameState(null);
      try {
        const res = await api.nextKHanchan(sessionId);
        setActiveKSessionId(res.session.session_id);
        setGameState(res.state);
        setPeekedAdvice(null);
        connectGameWs(res.game_id);
      } catch (e) {
        setErrorMsg(`进入下一半庄失败：${e instanceof Error ? e.message : String(e)}`);
        setView('parlor');
      }
    },
    [connectGameWs],
  );

  const handleFinishKSession = useCallback(async () => {
    const sid = gameState?.k_session_info?.session_id || activeKSessionId;
    if (sid) {
      try {
        await api.finishKSession(sid);
      } catch {
        // ignore if already finished
      }
    }
    wsRef.current?.close();
    wsRef.current = null;
    setActiveKSessionId(null);
    setView('parlor');
  }, [gameState?.k_session_info?.session_id, activeKSessionId]);

  const handleStartLeagueRound = useCallback(
    async (leagueId: string) => {
      setErrorMsg('');
      setLastArcadeReq(null);
      setActiveKSessionId(null);
      setActiveLeagueId(leagueId);
      setShowHelpers(false);
      setShowCoachDrawer(false);
      setView('play');
      setGameState(null);
      try {
        const res = await api.startLeagueRound(leagueId);
        setGameState(res.state);
        setPeekedAdvice(null);
        connectGameWs(res.game_id);
      } catch (e) {
        setErrorMsg(`启动职业联赛轮次失败：${e instanceof Error ? e.message : String(e)}`);
        setView('league');
      }
    },
    [connectGameWs],
  );

  const handleResumeMatch = useCallback(async () => {
    setErrorMsg('');
    try {
      const res = await api.resumeLastGame();
      const useCoach = res.state.coach_mode !== 'off';
      setLastArcadeReq(null);
      setActiveKSessionId(null);
      setActiveLeagueId(null);
      setShowHelpers(useCoach);
      setShowCoachDrawer(useCoach);
      setGameState(res.state);
      setPeekedAdvice(null);
      setView('play');
      connectGameWs(res.game_id);
    } catch (e) {
      setErrorMsg(`恢复上次对局失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [connectGameWs]);

  const handleRematch = async () => {
    if (gameState?.arcade_info && lastArcadeReq) {
      await handleStartArcade(
        lastArcadeReq.scenarioId,
        lastArcadeReq.difficulty,
        lastArcadeReq.aiDelayMs,
      );
      return;
    }
    if (!lastConfig) {
      setView('lobby');
      return;
    }
    await handleStartMatch({
      config: lastConfig,
      showHelpers,
      showCoachDrawer,
    });
  };

  const handleBackToLobby = () => {
    const wasLeague = Boolean(gameState?.league_info || activeLeagueId);
    const wasParlor = Boolean(gameState?.k_session_info || activeKSessionId);
    const wasArcade = Boolean(gameState?.arcade_info || lastArcadeReq);
    wsRef.current?.close();
    wsRef.current = null;
    if (wasLeague) {
      setView('league');
    } else if (wasParlor) {
      setView('parlor');
    } else if (wasArcade) {
      setView('arcade');
    } else {
      setView('lobby');
    }
  };

  const sendWs = (payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify(payload));
        return true;
      } catch {
        wsRef.current = null;
        return false;
      }
    }
    return false;
  };

  const handleAction = async (actionIndex: number) => {
    if (!gameState) return;
    if (!sendWs({ type: 'action', action_index: actionIndex, step_id: gameState.step_id })) {
      try {
        const st = await api.sendAction(gameState.game_id, actionIndex, gameState.step_id);
        applyGameState(st);
      } catch (e) {
        setErrorMsg(`提交操作失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };

  const handleNextRound = async () => {
    if (!gameState) return;
    if (!sendWs({ type: 'next_round' })) {
      const st = await api.nextRound(gameState.game_id);
      applyGameState(st);
    }
  };

  const handlePeek = async () => {
    if (!gameState) return;
    setPeeking(true);
    try {
      const res = await api.peekCoach(gameState.game_id);
      setPeekedAdvice(res.advice);
    } finally {
      setPeeking(false);
    }
  };

  const handleChangeCoachEngine = async (engineId: string) => {
    if (!gameState) return;
    const st = await api.updateCoachSettings(gameState.game_id, { engine_id: engineId });
    applyGameState(st);
    setPeekedAdvice(null);
  };

  const handleChangeCoachMode = async (mode: 'off' | 'peek' | 'live') => {
    if (!gameState) return;
    const st = await api.updateCoachSettings(gameState.game_id, { mode });
    applyGameState(st);
    if (mode !== 'peek') setPeekedAdvice(null);
  };

  const handleToggleCoachDrawer = async () => {
    const nextOpen = !showCoachDrawer;
    setShowCoachDrawer(nextOpen);
    if (gameState) {
      const targetMode = nextOpen
        ? gameState.coach_mode === 'off'
          ? 'live'
          : gameState.coach_mode
        : 'off';
      const st = await api.updateCoachSettings(gameState.game_id, { mode: targetMode });
      applyGameState(st);
    }
  };

  const handleToggle = async (key: keyof TenhouToggles, value: boolean) => {
    if (!gameState) return;
    const st = await api.updateToggles(gameState.game_id, { [key]: value });
    applyGameState(st);
  };

  const handleSaveAndReview = async () => {
    if (!gameState) return;
    const res = await api.saveReplayNow(gameState.game_id);
    setReviewReplayId(res.replay_id);
    setView('review');
  };

  const handleExportLiveLlm = async () => {
    if (!gameState) return;
    setExportingLiveLlm(true);
    try {
      const pkt = await api.getLiveLlmPacket(gameState.game_id);
      setLiveLlmPacket(pkt);
    } catch (e) {
      setErrorMsg(`打包 LLM 局面协议失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExportingLiveLlm(false);
    }
  };

  const handleTakeoverFromReplay = useCallback(
    async (replayId: string, eventIndex: number, humanSeat: number) => {
      setErrorMsg('');
      const mortal = engines.find((e) => e.available && e.id.startsWith('mortal'))?.id || 'balanced';
      const res = await api.takeoverReplay(replayId, {
        event_index: eventIndex,
        human_seat: humanSeat,
        coach_engine: mortal,
        coach_mode: 'live',
        opponent_engine: mortal,
      });
      setShowHelpers(true);
      setShowCoachDrawer(true);
      setLastArcadeReq(null);
      setActiveKSessionId(null);
      setActiveLeagueId(null);
      setGameState(res.state);
      setPeekedAdvice(null);
      setView('play');
      connectGameWs(res.game_id);
    },
    [engines, connectGameWs],
  );

  const openReview = (replayId?: string) => {
    if (replayId) setReviewReplayId(replayId);
    setView('review');
  };

  const activeCoachAdvice =
    showCoachDrawer && gameState
      ? gameState.coach_mode === 'live'
        ? gameState.coach_advice
        : gameState.coach_mode === 'peek'
          ? peekedAdvice
          : null
      : null;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#081310] text-stone-100 overflow-hidden">
      {/* Unified Slim Header (ultra-minimal during pure match, full nav in lobby/review) */}
      <header className="h-11 bg-[#0b1815] border-b border-emerald-900/60 px-3.5 flex items-center justify-between shrink-0">
        {view === 'play' ? (
          <>
            <div className="flex items-center gap-2.5 text-xs">
              <button
                type="button"
                onClick={handleBackToLobby}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {gameState?.league_info
                  ? '返回职业联赛'
                  : gameState?.k_session_info
                    ? '返回雀庄'
                    : gameState?.arcade_info
                      ? '返回体验馆'
                      : '返回大厅'}
              </button>
              {gameState?.league_info ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-200 border border-amber-400/50 text-[11px] font-bold">
                  <Trophy className="w-3 h-3 text-amber-300" />
                  职业联赛 · 第 {gameState.league_info.round_number} 轮 · {gameState.league_info.rule_short}
                </span>
              ) : gameState?.k_session_info ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-200 border border-amber-400/50 text-[11px] font-bold">
                  <Coins className="w-3 h-3 text-amber-300" />
                  模拟打K · 第 {gameState.k_session_info.current_hanchan_index}/
                  {gameState.k_session_info.total_hanchans} 庄 · {gameState.k_session_info.rules_label}
                </span>
              ) : gameState?.arcade_info ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-200 border border-amber-400/50 text-[11px] font-bold">
                  <Sparkles className="w-3 h-3 text-amber-300" />
                  娱乐剧本 ·{' '}
                  {gameState.arcade_info.mystery && gameState.status === 'playing'
                    ? '神秘役满盲盒'
                    : gameState.arcade_info.title}{' '}
                  · {gameState.arcade_info.difficulty_label}
                </span>
              ) : (
                <span className="text-stone-400">
                  {gameState?.mode === '4p-red-half'
                    ? '四麻半庄'
                    : gameState?.mode === '4p-red-single'
                      ? '四麻一局'
                      : '四麻东风'}
                  {' · '}
                  {gameState?.rule_preset === 'saikouisen'
                    ? '最高位战（无赤）'
                    : gameState?.rule_preset === 'jpml_a'
                      ? '联盟公式A（无赤/无一发/无里）'
                      : gameState?.rule_preset === 'parlor_official'
                        ? '全国雀庄公式'
                        : gameState?.rule_preset === 'mleague'
                          ? 'M-League'
                          : gameState?.rule_preset === 'majsoul'
                            ? '雀魂规则'
                            : '天凤·赤'}
                </span>
              )}
              {gameState && gameState.human_seat < 0 && (
                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/40 text-[11px]">
                  4 AI 观战中
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs">
              {gameState && gameState.human_seat >= 0 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      gameState.arcade_info
                        ? setArcadeScoreQuiz((v) => !v)
                        : setScoreQuizEnabled((v) => !v)
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer transition-colors ${
                      (gameState.arcade_info ? arcadeScoreQuiz : scoreQuizEnabled)
                        ? 'bg-amber-600/35 border-amber-400/60 text-amber-100'
                        : 'bg-white/5 border-white/10 text-stone-400 hover:text-stone-200'
                    }`}
                    title="自己胡牌时先让你自己尝试报番数与点数"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    报点练习
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowHelpers((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer transition-colors ${
                      showHelpers
                        ? 'bg-emerald-700/40 border-emerald-400/60 text-emerald-100'
                        : 'bg-white/5 border-white/10 text-stone-400 hover:text-stone-200'
                    }`}
                    title="开关向听数与悬停进张辅助提示"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    牌效提示
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleCoachDrawer}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer transition-colors ${
                      showCoachDrawer
                        ? 'bg-emerald-600 border-emerald-400 text-white font-semibold'
                        : 'bg-white/5 border-white/10 text-stone-300 hover:text-white'
                    }`}
                  >
                    <Brain className="w-3.5 h-3.5" />
                    AI 指导
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setShowLlmSettings(true)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer transition-colors ${
                  llmConfigured
                    ? 'bg-emerald-950/60 hover:bg-emerald-900/60 border-emerald-500/45 text-emerald-100'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/45 text-amber-200'
                }`}
                title="配置直连 LLM 教练（DeepSeek / Gemini / OpenAI / Ollama）"
              >
                <Bot className="w-3.5 h-3.5 text-amber-300" />
                <span>{llmConfigured ? (llmModelName ? `LLM · ${llmModelName}` : 'LLM 已连') : '配置 LLM 教练'}</span>
                {llmConfigured && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
              </button>

              {!gameState?.arcade_info && !gameState?.k_session_info && (
                <button
                  type="button"
                  disabled={!gameState}
                  onClick={handleSaveAndReview}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 hover:text-white cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  复盘
                </button>
              )}
              {!gameState?.k_session_info && !gameState?.league_info && (
                <button
                  type="button"
                  onClick={handleRematch}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer ${
                    gameState?.arcade_info
                      ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/50 text-amber-200 font-semibold'
                      : 'bg-white/5 hover:bg-white/10 border-white/10 text-stone-300 hover:text-white'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {gameState?.arcade_info ? '再来一把' : '重开'}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded bg-emerald-600 flex items-center justify-center font-black text-xs text-white shadow">
                  雀
                </div>
                <span className="font-bold tracking-wide text-sm text-stone-100">雀道 · 本地日麻</span>
              </div>

              <nav className="flex items-center gap-1 bg-black/35 p-0.5 rounded-lg border border-white/10">
                <button
                  type="button"
                  onClick={() => setView('lobby')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    view === 'lobby'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <Home className="w-3.5 h-3.5" />
                  对局大厅
                </button>
                <button
                  type="button"
                  onClick={() => setView('league')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    view === 'league'
                      ? 'bg-gradient-to-r from-amber-500 to-emerald-500 text-stone-950 font-extrabold shadow'
                      : 'text-amber-200 hover:text-amber-100'
                  }`}
                >
                  <Trophy className="w-3.5 h-3.5" />
                  职业联赛
                </button>
                <button
                  type="button"
                  onClick={() => setView('arcade')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    view === 'arcade'
                      ? 'bg-gradient-to-r from-amber-500 to-yellow-500 text-stone-950 font-extrabold shadow'
                      : 'text-amber-300/85 hover:text-amber-200'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  役满娱乐
                </button>
                <button
                  type="button"
                  onClick={() => setView('parlor')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    view === 'parlor'
                      ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-stone-950 font-extrabold shadow'
                      : 'text-amber-200/80 hover:text-amber-100'
                  }`}
                >
                  <Coins className="w-3.5 h-3.5" />
                  模拟打K
                </button>
                <button
                  type="button"
                  onClick={() => setView('training')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    view === 'training'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <Target className="w-3.5 h-3.5" />
                  特训道场
                </button>
                <button
                  type="button"
                  onClick={() => setView('review')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    view === 'review'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  牌谱复盘
                </button>
                <button
                  type="button"
                  onClick={() => setView('stats')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    view === 'stats'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  生涯数据
                </button>
              </nav>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowLlmSettings(true)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                  llmConfigured
                    ? 'bg-emerald-950/60 hover:bg-emerald-900/60 border-emerald-500/45 text-emerald-100'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-stone-200'
                }`}
                title="配置直连 LLM 教练（DeepSeek / Gemini / OpenAI / Ollama）"
              >
                <Bot className="w-3.5 h-3.5 text-amber-300" />
                <span>{llmConfigured ? (llmModelName ? `LLM · ${llmModelName}` : 'LLM 已连') : '配置 LLM 教练'}</span>
                {llmConfigured && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
              </button>
              <button
                type="button"
                onClick={() => setShowModels(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                模型库
              </button>
            </div>
          </>
        )}
      </header>

      {errorMsg && (
        <div className="bg-red-950/85 border-b border-red-500/40 px-4 py-1.5 text-xs text-red-200 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="underline cursor-pointer">
            关闭
          </button>
        </div>
      )}

      {/* Active View */}
      {view === 'lobby' && (
        <LobbyPage
          engines={engines}
          onStartMatch={handleStartMatch}
          onResumeMatch={handleResumeMatch}
          onOpenReview={openReview}
          onOpenModels={() => setShowModels(true)}
          onOpenLeague={() => setView('league')}
          onOpenArcade={() => setView('arcade')}
          onOpenParlor={() => setView('parlor')}
        />
      )}

      {view === 'league' && (
        <LeaguePage onStartRound={handleStartLeagueRound} onOpenReview={openReview} />
      )}

      {view === 'arcade' && <YakuArcadePage onStartScenario={handleStartArcade} />}

      {view === 'parlor' && (
        <KParlorPage
          engines={engines}
          onStartSession={handleStartKSession}
          onContinueSession={handleContinueKSession}
        />
      )}

      {view === 'play' && (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className="flex-1 min-w-0 min-h-0">
            {gameState ? (
              <MahjongTable
                kyokuLabel={gameState.kyoku_label}
                honba={gameState.honba}
                riichiSticks={gameState.riichi_sticks}
                remainingTiles={gameState.remaining_tiles}
                doraIndicators={gameState.dora_indicators}
                currentTurn={gameState.current_turn}
                perspectiveSeat={gameState.human_seat >= 0 ? gameState.human_seat : 0}
                players={gameState.players}
                modeLabel={
                  (gameState.mode === '4p-red-half'
                    ? '半庄'
                    : gameState.mode === '4p-red-single'
                      ? '一局'
                      : '东风') +
                  (gameState.rule_preset === 'saikouisen' || gameState.rule_preset === 'jpml_a'
                    ? '·无赤'
                    : '·赤')
                }
                status={gameState.status}
                legalActions={gameState.legal_actions}
                discardHints={gameState.discard_hints}
                shanten={gameState.shanten}
                isTenpai={gameState.is_tenpai}
                waits={gameState.waits}
                furitenStatus={gameState.furiten_status}
                lastBanner={gameState.last_banner}
                roundSummary={gameState.round_summary}
                gameSummary={gameState.game_summary}
                coachAdvice={activeCoachAdvice}
                tenhouToggles={gameState.tenhou_toggles}
                revealAllHands={gameState.human_seat < 0}
                showHelpers={showHelpers}
                scoreQuizEnabled={gameState.arcade_info ? arcadeScoreQuiz : scoreQuizEnabled}
                arcadeInfo={gameState.arcade_info}
                kSessionInfo={gameState.k_session_info}
                leagueInfo={gameState.league_info}
                onAction={handleAction}
                onNextRound={handleNextRound}
                onToggle={handleToggle}
                onNewGame={handleBackToLobby}
                onRematch={handleRematch}
                onNextKHanchan={() => {
                  const sid = gameState.k_session_info?.session_id || activeKSessionId;
                  if (sid) handleContinueKSession(sid);
                }}
                onFinishKSession={handleFinishKSession}
                onNextLeagueRound={() => {
                  const lid = gameState.league_info?.league_id || activeLeagueId;
                  if (lid) handleStartLeagueRound(lid);
                }}
                onOpenReview={openReview}
              />
            ) : (
              <div className="w-full h-full tenhou-felt flex items-center justify-center text-stone-200 text-sm">
                正在初始化牌桌与 AI 引擎…
              </div>
            )}
          </div>

          {/* Right Coach Panel ONLY rendered when user enabled AI 指导 (hidden in Pure Play!) */}
          {showCoachDrawer && gameState && gameState.human_seat >= 0 && (
            <CoachPanel
              state={gameState}
              engines={engines}
              peekedAdvice={peekedAdvice}
              peeking={peeking}
              exportingLlm={exportingLiveLlm}
              llmConfigured={llmConfigured}
              llmModelName={llmModelName}
              onChangeCoachEngine={handleChangeCoachEngine}
              onChangeCoachMode={handleChangeCoachMode}
              onPeek={handlePeek}
              onExportLlm={handleExportLiveLlm}
              onOpenLlmSettings={() => setShowLlmSettings(true)}
              onSaveAndReview={handleSaveAndReview}
            />
          )}
        </div>
      )}

      {view === 'training' && <TrainingDojo engines={engines} />}

      {view === 'review' && (
        <ReviewWorkspace
          engines={engines}
          initialReplayId={reviewReplayId}
          onTakeover={handleTakeoverFromReplay}
        />
      )}

      {view === 'stats' && (
        <StatsPanel
          onOpenReview={(rid) => openReview(rid)}
          onOpenTraining={() => setView('training')}
        />
      )}

      {liveLlmPacket && (
        <LlmShareModal packet={liveLlmPacket} onClose={() => setLiveLlmPacket(null)} />
      )}

      {showModels && (
        <ModelManagerModal
          engines={engines}
          onClose={() => setShowModels(false)}
          onRefreshEngines={loadEngines}
        />
      )}

      {showLlmSettings && (
        <LlmSettingsModal
          onClose={() => setShowLlmSettings(false)}
          onSaved={(s) => {
            setLlmConfigured(s.configured);
            setLlmModelName(s.model || '');
          }}
        />
      )}
    </div>
  );
}
