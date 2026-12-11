use crate::tile::Tile34;

/// Suit-level DP table: `dp[has_pair (0..2)][melds (0..5)] = max_taatsu` (`-1` = unreachable).
type SuitDp = [[i8; 5]; 2];

const NEG_INF: i8 = -1;
const IDENTITY_DP: SuitDp = [[0, -1, -1, -1, -1], [-1, -1, -1, -1, -1]];

#[inline]
const fn empty_dp() -> SuitDp {
    [[NEG_INF; 5]; 2]
}

/// Canonical-order suit DFS eliminating duplicate extraction permutations at the same index.
///
/// `stage`:
/// - `0`: Koutsu (3 of `i`)
/// - `1`: Shuntsu (`i, i+1, i+2`)
/// - `2`: Pair (2 of `i`, sets `has_pair = 1`)
/// - `3`: Pair-taatsu (2 of `i`)
/// - `4`: Ryanmen/Penchan (`i, i+1`)
/// - `5`: Kanchan (`i, i+2`)
fn dfs_suit(
    c: &mut [u8; 9],
    idx: usize,
    stage: u8,
    m: usize,
    t: usize,
    has_pair: usize,
    dp: &mut SuitDp,
) {
    let mut i = idx;
    let mut st = stage;
    while i < 9 && c[i] == 0 {
        i += 1;
        st = 0;
    }
    if i == 9 {
        let mm = m.min(4);
        let tt = (t as i8).min(4);
        if tt > dp[has_pair][mm] {
            dp[has_pair][mm] = tt;
        }
        return;
    }

    // 0. Koutsu
    if st == 0 && c[i] >= 3 {
        c[i] -= 3;
        dfs_suit(c, i, 0, m + 1, t, has_pair, dp);
        c[i] += 3;
    }

    // 1. Shuntsu
    if st <= 1 && i <= 6 && c[i + 1] >= 1 && c[i + 2] >= 1 {
        c[i] -= 1;
        c[i + 1] -= 1;
        c[i + 2] -= 1;
        dfs_suit(c, i, 1, m + 1, t, has_pair, dp);
        c[i] += 1;
        c[i + 1] += 1;
        c[i + 2] += 1;
    }

    // 2. Pair (at most one pair across the whole hand)
    if st <= 2 && has_pair == 0 && c[i] >= 2 {
        c[i] -= 2;
        dfs_suit(c, i, 3, m, t, 1, dp);
        c[i] += 2;
    }

    // 3..=5. Taatsu (only useful while m + t < 4)
    if m + t < 4 {
        if st <= 3 && c[i] >= 2 {
            c[i] -= 2;
            dfs_suit(c, i, 3, m, t + 1, has_pair, dp);
            c[i] += 2;
        }
        if st <= 4 && i <= 7 && c[i + 1] >= 1 {
            c[i] -= 1;
            c[i + 1] -= 1;
            dfs_suit(c, i, 4, m, t + 1, has_pair, dp);
            c[i] += 1;
            c[i + 1] += 1;
        }
        if st <= 5 && i <= 6 && c[i + 2] >= 1 {
            c[i] -= 1;
            c[i + 2] -= 1;
            dfs_suit(c, i, 5, m, t + 1, has_pair, dp);
            c[i] += 1;
            c[i + 2] += 1;
        }
    }

    // Done starting patterns at index `i`: skip remaining copies of `i`.
    let saved = c[i];
    c[i] = 0;
    dfs_suit(c, i + 1, 0, m, t, has_pair, dp);
    c[i] = saved;
}

#[inline]
fn solve_suit(slice: &[u8]) -> Option<SuitDp> {
    let mut sum = 0u8;
    let mut c = [0u8; 9];
    for i in 0..9 {
        let v = slice[i];
        c[i] = v;
        sum += v;
    }
    // 0 or 1 tile in a suit can never form a meld, pair, or taatsu.
    if sum <= 1 {
        return None;
    }
    let mut dp = empty_dp();
    dfs_suit(&mut c, 0, 0, 0, 0, 0, &mut dp);
    Some(dp)
}

#[inline]
fn merge_dp(a: &SuitDp, b: &SuitDp) -> SuitDp {
    let mut out = empty_dp();
    for pa in 0..2 {
        for ma in 0..5 {
            let ta = a[pa][ma];
            if ta == NEG_INF {
                continue;
            }
            for pb in 0..(2 - pa) {
                for mb in 0..(5 - ma) {
                    let tb = b[pb][mb];
                    if tb == NEG_INF {
                        continue;
                    }
                    let sum_t = (ta + tb).min(4);
                    let slot = &mut out[pa + pb][ma + mb];
                    if sum_t > *slot {
                        *slot = sum_t;
                    }
                }
            }
        }
    }
    out
}

#[inline]
fn solve_honors(honors: &[u8]) -> Option<SuitDp> {
    let mut any_pair_or_more = false;
    for &cnt in honors {
        if cnt >= 2 {
            any_pair_or_more = true;
            break;
        }
    }
    if !any_pair_or_more {
        return None;
    }
    let mut dp = IDENTITY_DP;
    for &cnt in honors {
        if cnt < 2 {
            continue;
        }
        let mut next = dp;
        for p in 0..2 {
            for m in 0..5 {
                let t = dp[p][m];
                if t == NEG_INF {
                    continue;
                }
                if cnt >= 3 && m < 4 && t > next[p][m + 1] {
                    next[p][m + 1] = t;
                }
                let nt = (t + 1).min(4);
                if nt > next[p][m] {
                    next[p][m] = nt;
                }
                if p == 0 && t > next[1][m] {
                    next[1][m] = t;
                }
                if cnt == 4 && p == 0 && nt > next[1][m] {
                    next[1][m] = nt;
                }
            }
        }
        dp = next;
    }
    Some(dp)
}

/// Standard 4-meld + 1-pair shanten (`-1` = winning, `0` = tenpai).
#[inline]
pub fn shanten_standard(counts: &[u8; 34], open_melds: usize) -> i8 {
    let need_m = 4usize.saturating_sub(open_melds);
    let mut dp = IDENTITY_DP;

    if let Some(d) = solve_suit(&counts[0..9]) {
        dp = d;
    }
    if let Some(d) = solve_suit(&counts[9..18]) {
        dp = merge_dp(&dp, &d);
    }
    if let Some(d) = solve_suit(&counts[18..27]) {
        dp = merge_dp(&dp, &d);
    }
    if let Some(d) = solve_honors(&counts[27..34]) {
        dp = merge_dp(&dp, &d);
    }

    let mut best: i8 = 8;
    for p in 0..2 {
        for m in 0..=need_m {
            let t = dp[p][m];
            if t == NEG_INF {
                continue;
            }
            let t_used = (t as usize).min(need_m - m);
            let sh = (2 * need_m) as i8 - (2 * m) as i8 - t_used as i8 - p as i8;
            if sh < best {
                best = sh;
            }
        }
    }
    best
}

/// Chiitoitsu (7 pairs) shanten. Only valid when `open_melds == 0`.
#[inline]
pub fn shanten_chiitoitsu(counts: &[u8; 34]) -> i8 {
    let mut pairs = 0i8;
    let mut kinds = 0i8;
    for &c in counts {
        if c >= 1 {
            kinds += 1;
        }
        if c >= 2 {
            pairs += 1;
        }
    }
    6 - pairs + (7 - kinds).max(0)
}

/// Kokushi Musou (13 orphans) shanten. Only valid when `open_melds == 0`.
#[inline]
pub fn shanten_kokushi(counts: &[u8; 34]) -> i8 {
    let mut unique = 0i8;
    let mut has_pair = 0i8;
    for &idx in &Tile34::YAOCHUU {
        let c = counts[idx as usize];
        if c >= 1 {
            unique += 1;
        }
        if c >= 2 {
            has_pair = 1;
        }
    }
    13 - unique - has_pair
}

/// Minimum shanten across Standard, Chiitoitsu, and Kokushi Musou.
#[inline]
pub fn calculate_shanten(counts: &[u8; 34]) -> i8 {
    let total: usize = counts.iter().map(|&c| c as usize).sum();
    let open_melds = 14usize.saturating_sub(total) / 3;
    calculate_shanten_with_melds(counts, open_melds)
}

#[inline]
pub fn calculate_shanten_with_melds(counts: &[u8; 34], open_melds: usize) -> i8 {
    let mut best = shanten_standard(counts, open_melds);
    if open_melds == 0 {
        best = best
            .min(shanten_chiitoitsu(counts))
            .min(shanten_kokushi(counts));
    }
    best
}

/// Compute a 34-bit mask of all waiting tiles (`bit t` set iff adding `Tile34(t)` completes the hand).
/// Returns `0` in O(1) when not in tenpai.
#[inline]
pub fn tenpai_waits_mask(counts: &[u8; 34], open_melds: usize) -> u64 {
    if calculate_shanten_with_melds(counts, open_melds) > 0 {
        return 0;
    }
    // Candidate pruning: only tiles within distance <= 2 of an existing tile (or yaochuu if Kokushi)
    // can possibly complete a hand.
    let mut c = *counts;
    let mut mask = 0u64;
    let check_kokushi = open_melds == 0 && shanten_kokushi(&c) == 0;
    for t in 0..34u8 {
        let idx = t as usize;
        if c[idx] >= 4 {
            continue;
        }
        // Quick neighborhood filter (skip isolated tiles with no neighbors unless Kokushi)
        if !check_kokushi {
            let has_near = if t >= 27 {
                c[idx] > 0
            } else {
                let pos = idx % 9;
                c[idx] > 0
                    || (pos >= 1 && c[idx - 1] > 0)
                    || (pos <= 7 && c[idx + 1] > 0)
                    || (pos >= 2 && c[idx - 2] > 0)
                    || (pos <= 6 && c[idx + 2] > 0)
            };
            if !has_near {
                continue;
            }
        }
        c[idx] += 1;
        if calculate_shanten_with_melds(&c, open_melds) == -1 {
            mask |= 1u64 << t;
        }
        c[idx] -= 1;
    }
    mask
}

/// Compute all waiting tiles (0..34) that complete a 3k+1 closed hand (`shanten == -1` after adding),
/// excluding tiles of which the player already holds 4 copies in hand.
pub fn tenpai_waits(counts: &[u8; 34], open_melds: usize) -> Vec<Tile34> {
    let mut mask = tenpai_waits_mask(counts, open_melds);
    let mut waits = Vec::new();
    while mask != 0 {
        let t = mask.trailing_zeros() as u8;
        waits.push(Tile34::from_raw_unchecked(t));
        mask &= mask - 1;
    }
    waits
}

/// Compute tiles that strictly improve shanten (or win if shanten == 0) for a 3k+1 hand.
pub fn ukeire_tiles(counts: &[u8; 34], open_melds: usize) -> (i8, Vec<Tile34>) {
    let sh = calculate_shanten_with_melds(counts, open_melds);
    if sh < 0 {
        return (sh, Vec::new());
    }
    if sh == 0 {
        return (0, tenpai_waits(counts, open_melds));
    }
    let mut c = *counts;
    let mut improving = Vec::new();
    for t in 0..34u8 {
        if c[t as usize] >= 4 {
            continue;
        }
        c[t as usize] += 1;
        if calculate_shanten_with_melds(&c, open_melds) < sh {
            improving.push(Tile34::from_raw_unchecked(t));
        }
        c[t as usize] -= 1;
    }
    (sh, improving)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tile::{parse_hand_136, tiles_to_counts34};

    fn sh(spec: &str) -> i8 {
        let tiles = parse_hand_136(spec).unwrap();
        calculate_shanten(&tiles_to_counts34(&tiles))
    }

    #[test]
    fn test_shanten_classic_cases() {
        assert_eq!(sh("123m456p789s11222z"), -1);
        assert_eq!(sh("123m456p789s111z23z"), 0);
        assert_eq!(sh("123m456p789s23p11z"), 0);
        assert_eq!(sh("123m456p789s23p55z"), 0);
        assert_eq!(sh("112233m445566p7s"), 0);
        assert_eq!(sh("112233m445566p77s"), -1);
        assert_eq!(sh("111122223333m4s"), 0);
        let trap = parse_hand_136("111122223333m4s").unwrap();
        assert_eq!(shanten_chiitoitsu(&tiles_to_counts34(&trap)), 6);
        assert_eq!(sh("19m19p19s1234567z"), 0);
        assert_eq!(sh("19m19p19s12345677z"), -1);
        assert_eq!(sh("1112345678999m"), 0);
    }

    #[test]
    fn test_chuuren_nine_waits() {
        let tiles = parse_hand_136("1112345678999m").unwrap();
        let waits = tenpai_waits(&tiles_to_counts34(&tiles), 0);
        assert_eq!(waits.len(), 9);
    }

    #[test]
    fn test_open_melds_shanten() {
        let tiles = parse_hand_136("5z").unwrap();
        assert_eq!(
            calculate_shanten_with_melds(&tiles_to_counts34(&tiles), 4),
            0
        );
        let win = parse_hand_136("55z").unwrap();
        assert_eq!(
            calculate_shanten_with_melds(&tiles_to_counts34(&win), 4),
            -1
        );
    }
}
