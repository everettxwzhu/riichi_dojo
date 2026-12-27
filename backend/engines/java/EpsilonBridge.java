import com.epsilon.client.ObservedRoundState;
import com.epsilon.client.riichi.MjaiRoundState;
import com.epsilon.core.Action;
import com.epsilon.core.GameState;
import com.epsilon.core.Hand;
import com.epsilon.core.Meld;
import com.epsilon.core.PublicObservation;
import com.epsilon.core.TurnEvent;
import com.epsilon.engine.ActionGenerator;
import com.epsilon.engine.EngineActionBuffer;
import com.epsilon.engine.PostCallDiscards;
import com.epsilon.prism.play.PrismReviewPolicyProvider;
import com.epsilon.spi.ReviewEvaluation;
import com.epsilon.spi.ReviewPolicy;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Lightweight single-JVM JSONL bridge for Epsilon-Prism v760.
 * Multiplexes arbitrary MJAI sessions over stdin/stdout sharing one loaded ReviewPolicy instance.
 *
 * Protocol (1 JSON object per line on stdin -> 1 JSON object per line on stdout):
 *   {"cmd":"open","sid":1,"seat":0}
 *   {"cmd":"feed","sid":1,"events":[...mjai objects...],"need_action":true}
 *   {"cmd":"close","sid":1}
 *   {"cmd":"quit"}
 */
public final class EpsilonBridge {

  private static final Gson GSON = new Gson();
  private static final String[] TILE34_TO_MJAI = {
      "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m",
      "1p", "2p", "3p", "4p", "5p", "6p", "7p", "8p", "9p",
      "1s", "2s", "3s", "4s", "5s", "6s", "7s", "8s", "9s",
      "E", "S", "W", "N", "P", "F", "C"
  };

  private static final class Session {
    final int seat;
    final MjaiRoundState state;
    final ActionGenerator generator = new ActionGenerator();
    final EngineActionBuffer postCallBuffer = new EngineActionBuffer();
    TurnEvent.Draw lastSelfDraw;
    JsonObject pendingRiichiResponse;
    JsonObject lastResponseJson;

    Session(int seat) {
      this.seat = seat;
      this.state = new MjaiRoundState(seat);
    }
  }

  private static String tileName(int tileType, boolean isAka) {
    if (tileType < 0 || tileType >= 34) {
      return "?";
    }
    String base = TILE34_TO_MJAI[tileType];
    if (isAka && (tileType == 4 || tileType == 13 || tileType == 22)) {
      return base + "r";
    }
    return base;
  }

  private static String[] chiConsumedTiles(int[] chiTypes, int calledTileType, boolean usesAkaFromHand) {
    List<String> out = new ArrayList<>(2);
    boolean skippedCalled = false;
    for (int t : chiTypes) {
      if (!skippedCalled && t == calledTileType) {
        skippedCalled = true;
        continue;
      }
      boolean aka = usesAkaFromHand && (t == 4 || t == 13 || t == 22);
      out.add(tileName(t, aka));
    }
    return out.toArray(new String[0]);
  }

  private static JsonObject actionToMjai(Action action, int seat, int targetSeat, String calledPai) {
    JsonObject obj = new JsonObject();
    Action.Type type = action.type();
    switch (type) {
      case DAHAI -> {
        obj.addProperty("type", "dahai");
        obj.addProperty("actor", seat);
        obj.addProperty("pai", tileName(action.tileType(), action.usesAkaTileFromHand()));
        obj.addProperty("tsumogiri", action.isTsumogiri());
      }
      case RIICHI_DAHAI -> {
        obj.addProperty("type", "reach");
        obj.addProperty("actor", seat);
      }
      case CHI -> {
        obj.addProperty("type", "chi");
        obj.addProperty("actor", seat);
        if (targetSeat >= 0) obj.addProperty("target", targetSeat);
        if (calledPai != null) obj.addProperty("pai", calledPai);
        JsonArray consumed = new JsonArray();
        for (String c : chiConsumedTiles(action.chiTileTypes(), action.tileType(), action.usesAkaTileFromHand())) {
          consumed.add(c);
        }
        obj.add("consumed", consumed);
      }
      case PON -> {
        obj.addProperty("type", "pon");
        obj.addProperty("actor", seat);
        if (targetSeat >= 0) obj.addProperty("target", targetSeat);
        if (calledPai != null) obj.addProperty("pai", calledPai);
        JsonArray consumed = new JsonArray();
        int tt = action.tileType();
        if (action.usesAkaTileFromHand() && (tt == 4 || tt == 13 || tt == 22)) {
          consumed.add(tileName(tt, true));
          consumed.add(tileName(tt, false));
        } else {
          consumed.add(tileName(tt, false));
          consumed.add(tileName(tt, false));
        }
        obj.add("consumed", consumed);
      }
      case DAIMINKAN -> {
        obj.addProperty("type", "daiminkan");
        obj.addProperty("actor", seat);
        if (targetSeat >= 0) obj.addProperty("target", targetSeat);
        if (calledPai != null) obj.addProperty("pai", calledPai);
      }
      case ANKAN -> {
        obj.addProperty("type", "ankan");
        obj.addProperty("actor", seat);
        int tt = action.tileType();
        JsonArray consumed = new JsonArray();
        if (tt == 4 || tt == 13 || tt == 22) {
          consumed.add(tileName(tt, true));
          consumed.add(tileName(tt, false));
          consumed.add(tileName(tt, false));
          consumed.add(tileName(tt, false));
        } else {
          for (int k = 0; k < 4; k++) consumed.add(tileName(tt, false));
        }
        obj.add("consumed", consumed);
      }
      case KAKAN -> {
        obj.addProperty("type", "kakan");
        obj.addProperty("actor", seat);
        obj.addProperty("pai", tileName(action.tileType(), action.usesAkaTileFromHand()));
      }
      case TSUMO_AGARI -> {
        obj.addProperty("type", "hora");
        obj.addProperty("actor", seat);
        obj.addProperty("target", seat);
        if (calledPai != null) obj.addProperty("pai", calledPai);
      }
      case RON_AGARI -> {
        obj.addProperty("type", "hora");
        obj.addProperty("actor", seat);
        if (targetSeat >= 0) obj.addProperty("target", targetSeat);
        if (calledPai != null) obj.addProperty("pai", calledPai);
      }
      case KYUSHU_KYUHAI -> {
        obj.addProperty("type", "ryukyoku");
        obj.addProperty("actor", seat);
      }
      default -> obj.addProperty("type", "none");
    }
    return obj;
  }

  private static JsonObject riichiDiscardMjai(Action action, int seat) {
    JsonObject obj = new JsonObject();
    obj.addProperty("type", "dahai");
    obj.addProperty("actor", seat);
    obj.addProperty("pai", tileName(action.tileType(), action.usesAkaTileFromHand()));
    obj.addProperty("tsumogiri", action.isTsumogiri());
    return obj;
  }

  public static void main(String[] args) throws Exception {
    if (args.length < 1) {
      System.err.println("Usage: EpsilonBridge <snapshot_dir>");
      System.exit(2);
    }
    // Keep fd 1 strictly clean for JSONL responses; redirect all SLF4J/Logback stdout logs to stderr!
    PrintStream protocolOut = System.out;
    System.setOut(System.err);

    Path snapshotDir = Path.of(args[0]);
    PrismReviewPolicyProvider provider = new PrismReviewPolicyProvider();
    Map<Integer, Session> sessions = new HashMap<>();

    try (ReviewPolicy policy = provider.openReview(snapshotDir, Map.of());
        BufferedReader reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(protocolOut, StandardCharsets.UTF_8))) {

      // Signal readiness cleanly to parent Python process
      JsonObject ready = new JsonObject();
      ready.addProperty("ready", true);
      writer.write(GSON.toJson(ready));
      writer.newLine();
      writer.flush();

      String line;
      while ((line = reader.readLine()) != null) {
        line = line.trim();
        if (line.isEmpty()) continue;

        JsonObject resp = new JsonObject();
        try {
          JsonObject req = JsonParser.parseString(line).getAsJsonObject();
          String cmd = req.get("cmd").getAsString();

          if ("quit".equals(cmd)) {
            resp.addProperty("ok", true);
            writer.write(GSON.toJson(resp));
            writer.newLine();
            writer.flush();
            break;
          }

          int sid = req.get("sid").getAsInt();
          if ("open".equals(cmd)) {
            int seat = req.get("seat").getAsInt();
            sessions.put(sid, new Session(seat));
            resp.addProperty("ok", true);
          } else if ("close".equals(cmd)) {
            sessions.remove(sid);
            resp.addProperty("ok", true);
          } else if ("feed".equals(cmd)) {
            long t0 = System.nanoTime();
            Session sess = sessions.get(sid);
            if (sess == null) {
              throw new IllegalStateException("Unknown session id: " + sid);
            }
            boolean needAction = req.has("need_action") && req.get("need_action").getAsBoolean();
            JsonArray rawEvents = req.getAsJsonArray("events");

            JsonObject lastEv = null;
            JsonArray mjaiLines = new JsonArray();
            if (rawEvents != null) {
              for (JsonElement el : rawEvents) {
                JsonObject evObj = el.isJsonObject()
                    ? el.getAsJsonObject()
                    : JsonParser.parseString(el.getAsString()).getAsJsonObject();
                lastEv = evObj;
                String et = evObj.has("type") ? evObj.get("type").getAsString() : "";
                if ("start_kyoku".equals(et) || "end_kyoku".equals(et)) {
                  sess.lastSelfDraw = null;
                  sess.pendingRiichiResponse = null;
                }
                mjaiLines.add(GSON.toJson(evObj));
              }
            }

            if (mjaiLines.size() > 0) {
              sess.state.apply(mjaiLines);
            }

            ObservedRoundState round = sess.state.round();
            GameState gs = round != null ? round.state() : null;
            if (gs != null && gs.turnEvent() instanceof TurnEvent.Draw d && d.player() == sess.seat) {
              sess.lastSelfDraw = d;
            }

            if (!needAction) {
              resp.addProperty("ok", true);
            } else if (lastEv == null) {
              if (sess.lastResponseJson != null) {
                resp = sess.lastResponseJson;
              } else {
                resp.addProperty("ok", true);
                JsonObject none = new JsonObject();
                none.addProperty("type", "none");
                resp.add("reply", none);
                resp.add("candidates", new JsonArray());
              }
            } else {
              String lastType = lastEv.has("type") ? lastEv.get("type").getAsString() : "";
              int lastActor = lastEv.has("actor") ? lastEv.get("actor").getAsInt() : -1;
              String calledPai = lastEv.has("pai") && !lastEv.get("pai").isJsonNull()
                  ? lastEv.get("pai").getAsString()
                  : null;

              List<Action> legal = new ArrayList<>();
              if ("reach".equals(lastType) && lastActor == sess.seat) {
                // Reuse the exact PRISM-scored riichi discards computed on the preceding tsumo turn!
                if (sess.pendingRiichiResponse != null) {
                  resp = sess.pendingRiichiResponse;
                  sess.pendingRiichiResponse = null;
                  sess.lastResponseJson = resp;
                } else if (gs != null && sess.lastSelfDraw != null) {
                  // Fallback when coach turned on right after human clicked Reach:
                  // generate full turn actions so PRISM ValueGraphHead has paired dama discards, then filter!
                  List<Action> fullTurn = new ArrayList<>();
                  sess.generator.generateTurnActionsInto(fullTurn, gs, sess.seat, sess.lastSelfDraw);
                  List<Action> riichiOnly = new ArrayList<>();
                  for (Action a : fullTurn) {
                    if (a.type() == Action.Type.RIICHI_DAHAI) riichiOnly.add(a);
                  }
                  if (riichiOnly.size() == 1) {
                    JsonObject mj = riichiDiscardMjai(riichiOnly.get(0), sess.seat);
                    resp.addProperty("ok", true);
                    resp.add("reply", mj);
                    JsonArray cands = new JsonArray();
                    JsonObject c = new JsonObject();
                    c.add("mjai", mj);
                    c.addProperty("prob", 1.0);
                    cands.add(c);
                    resp.add("candidates", cands);
                    resp.addProperty("elapsed_ms", Math.round((System.nanoTime() - t0) / 1e6));
                    sess.lastResponseJson = resp;
                  } else if (!riichiOnly.isEmpty()) {
                    PublicObservation obs = gs.publicObservation(sess.seat);
                    ReviewEvaluation eval = policy.evaluate(obs, fullTurn);
                    resp = buildRiichiDiscardSubsetResponse(fullTurn, eval, sess.seat, t0);
                    sess.lastResponseJson = resp;
                  } else {
                    resp.addProperty("ok", true);
                    JsonObject none = new JsonObject();
                    none.addProperty("type", "none");
                    resp.add("reply", none);
                    resp.add("candidates", new JsonArray());
                  }
                } else {
                  resp.addProperty("ok", true);
                  JsonObject none = new JsonObject();
                  none.addProperty("type", "none");
                  resp.add("reply", none);
                  resp.add("candidates", new JsonArray());
                }
              } else if (gs != null) {
                TurnEvent te = gs.turnEvent();
                if (te instanceof TurnEvent.Draw draw && draw.player() == sess.seat) {
                  sess.generator.generateTurnActionsInto(legal, gs, sess.seat, draw);
                } else if (("chi".equals(lastType) || "pon".equals(lastType)) && lastActor == sess.seat) {
                  Hand selfHand = gs.hand(sess.seat);
                  Meld lastMeld = selfHand.meldCount() > 0 ? selfHand.meld(selfHand.meldCount() - 1) : null;
                  if (lastMeld != null) {
                    PostCallDiscards.generateInto(selfHand, lastMeld, sess.postCallBuffer);
                    legal.addAll(sess.postCallBuffer);
                  }
                } else if (te instanceof TurnEvent.ResponseSource src && lastActor != sess.seat) {
                  sess.generator.generateResponseActionsInto(legal, gs, sess.seat, src);
                }

                if (legal.isEmpty()) {
                  resp.addProperty("ok", true);
                  JsonObject none = new JsonObject();
                  none.addProperty("type", "none");
                  resp.add("reply", none);
                  resp.add("candidates", new JsonArray());
                  resp.addProperty("elapsed_ms", Math.round((System.nanoTime() - t0) / 1e6));
                } else if (legal.size() == 1) {
                  Action only = legal.get(0);
                  JsonObject mj = actionToMjai(only, sess.seat, lastActor, calledPai);
                  if (only.type() == Action.Type.RIICHI_DAHAI) {
                    JsonObject dmj = riichiDiscardMjai(only, sess.seat);
                    JsonObject rResp = new JsonObject();
                    rResp.addProperty("ok", true);
                    rResp.add("reply", dmj);
                    JsonArray rc = new JsonArray();
                    JsonObject ci = new JsonObject();
                    ci.add("mjai", dmj);
                    ci.addProperty("prob", 1.0);
                    rc.add(ci);
                    rResp.add("candidates", rc);
                    rResp.addProperty("elapsed_ms", 0);
                    sess.pendingRiichiResponse = rResp;
                  } else {
                    sess.pendingRiichiResponse = null;
                  }
                  resp.addProperty("ok", true);
                  resp.add("reply", mj);
                  JsonArray cands = new JsonArray();
                  JsonObject c = new JsonObject();
                  c.add("mjai", mj);
                  if (only.type() == Action.Type.RIICHI_DAHAI) {
                    c.addProperty("riichi_pai", tileName(only.tileType(), only.usesAkaTileFromHand()));
                  }
                  c.addProperty("prob", 1.0);
                  cands.add(c);
                  resp.addProperty("elapsed_ms", Math.round((System.nanoTime() - t0) / 1e6));
                  sess.lastResponseJson = resp;
                } else {
                  PublicObservation obs = gs.publicObservation(sess.seat);
                  ReviewEvaluation eval = policy.evaluate(obs, legal);
                  JsonObject built = buildDecisionResponse(legal, eval, sess.seat, lastActor, calledPai, false, t0);
                  // Pre-cache all scored RIICHI_DAHAI candidates for immediate post-reach discard reply
                  JsonObject riichiSubset = buildRiichiDiscardSubsetResponse(legal, eval, sess.seat, t0);
                  sess.pendingRiichiResponse = riichiSubset;
                  sess.lastResponseJson = built;
                  resp = built;
                }
              } else {
                resp.addProperty("ok", true);
                JsonObject none = new JsonObject();
                none.addProperty("type", "none");
                resp.add("reply", none);
                resp.add("candidates", new JsonArray());
              }
            }
          } else {
            throw new IllegalArgumentException("Unknown cmd: " + cmd);
          }
        } catch (Throwable ex) {
          resp = new JsonObject();
          resp.addProperty("ok", false);
          resp.addProperty("error", ex.getClass().getSimpleName() + ": " + ex.getMessage());
        }

        writer.write(GSON.toJson(resp));
        writer.newLine();
        writer.flush();
      }
    }
  }

  private static JsonObject buildRiichiDiscardSubsetResponse(
      List<Action> legal,
      ReviewEvaluation eval,
      int seat,
      long t0Nanos) {
    List<Integer> rIdxs = new ArrayList<>();
    for (int i = 0; i < legal.size(); i++) {
      if (legal.get(i).type() == Action.Type.RIICHI_DAHAI) {
        rIdxs.add(i);
      }
    }
    if (rIdxs.isEmpty()) {
      return null;
    }
    float[] allVals = eval.valued() ? eval.values() : eval.probabilities();
    float[] subVals = new float[rIdxs.size()];
    for (int j = 0; j < rIdxs.size(); j++) {
      subVals[j] = allVals[rIdxs.get(j)];
    }
    float[] subProbs = eval.valued()
        ? ReviewEvaluation.softmax(subVals, ReviewEvaluation.DISPLAY_TEMPERATURE)
        : subVals;

    Integer[] order = new Integer[rIdxs.size()];
    for (int j = 0; j < rIdxs.size(); j++) order[j] = j;
    Arrays.sort(order, (a, b) -> Float.compare(subVals[b], subVals[a]));

    JsonObject bestMjai = riichiDiscardMjai(legal.get(rIdxs.get(order[0])), seat);
    JsonArray cands = new JsonArray();
    int limit = Math.min(8, rIdxs.size());
    for (int r = 0; r < limit; r++) {
      int j = order[r];
      Action act = legal.get(rIdxs.get(j));
      JsonObject c = new JsonObject();
      c.add("mjai", riichiDiscardMjai(act, seat));
      c.addProperty("prob", subProbs[j]);
      if (eval.valued()) {
        c.addProperty("value", subVals[j]);
      }
      cands.add(c);
    }

    JsonObject out = new JsonObject();
    out.addProperty("ok", true);
    out.add("reply", bestMjai);
    out.add("candidates", cands);
    out.addProperty("elapsed_ms", Math.round((System.nanoTime() - t0Nanos) / 1e6));
    return out;
  }

  private static JsonObject buildDecisionResponse(
      List<Action> legal,
      ReviewEvaluation eval,
      int seat,
      int targetSeat,
      String calledPai,
      boolean postReachDiscardMode,
      long t0Nanos) {
    int n = legal.size();
    float[] values = eval.valued() ? eval.values() : null;
    float[] probs = (values != null)
        ? ReviewEvaluation.softmax(values, ReviewEvaluation.DISPLAY_TEMPERATURE)
        : eval.probabilities();

    Integer[] order = new Integer[n];
    for (int i = 0; i < n; i++) order[i] = i;
    Arrays.sort(order, (a, b) -> {
      float va = values != null ? values[a] : probs[a];
      float vb = values != null ? values[b] : probs[b];
      return Float.compare(vb, va);
    });

    JsonObject bestMjai = postReachDiscardMode
        ? riichiDiscardMjai(legal.get(order[0]), seat)
        : actionToMjai(legal.get(order[0]), seat, targetSeat, calledPai);

    JsonArray cands = new JsonArray();
    int limit = Math.min(8, n);
    for (int r = 0; r < limit; r++) {
      int idx = order[r];
      Action act = legal.get(idx);
      JsonObject mj = postReachDiscardMode
          ? riichiDiscardMjai(act, seat)
          : actionToMjai(act, seat, targetSeat, calledPai);
      JsonObject c = new JsonObject();
      c.add("mjai", mj);
      if (!postReachDiscardMode && act.type() == Action.Type.RIICHI_DAHAI) {
        c.addProperty("riichi_pai", tileName(act.tileType(), act.usesAkaTileFromHand()));
      }
      c.addProperty("prob", probs[idx]);
      if (values != null) {
        c.addProperty("value", values[idx]);
      }
      cands.add(c);
    }

    JsonObject out = new JsonObject();
    out.addProperty("ok", true);
    out.add("reply", bestMjai);
    out.add("candidates", cands);
    out.addProperty("elapsed_ms", Math.round((System.nanoTime() - t0Nanos) / 1e6));
    return out;
  }
}
