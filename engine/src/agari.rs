use serde::{Deserialize, Serialize};

use crate::tile::{Tile34, Tile136};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MeldType {
    Chi,
    Pon,
    Ankan,
    Kakan,
    Daiminkan,
}

impl MeldType {
    pub const fn as_str(self) -> &'static str {
        match self {
            MeldType::Chi => "chi",
            MeldType::Pon => "pon",
            MeldType::Ankan => "ankan",
            MeldType::Kakan => "kakan",
            MeldType::Daiminkan => "daiminkan",
        }
    }

    pub const fn is_kan(self) -> bool {
        matches!(
            self,
            MeldType::Ankan | MeldType::Kakan | MeldType::Daiminkan
        )
    }
}

/// Physical meld belonging to a player.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Meld {
    pub meld_type: MeldType,
    pub tiles: Vec<Tile136>,
    pub called_tile: Option<Tile136>,
    pub from_who: Option<u8>,
    /// True for Chi/Pon/Daiminkan/Kakan; false ONLY for Ankan (preserves Menzen).
    pub opened: bool,
}

impl Meld {
    pub fn to_group(&self) -> Group {
        let mut t34s: Vec<Tile34> = self.tiles.iter().map(|t| t.to_34()).collect();
        t34s.sort_unstable();
        let kind = match self.meld_type {
            MeldType::Chi => GroupKind::Shuntsu(t34s[0]),
            MeldType::Pon => GroupKind::Koutsu(t34s[0]),
            MeldType::Ankan | MeldType::Kakan | MeldType::Daiminkan => GroupKind::Kantsu(t34s[0]),
        };
        Group {
            kind,
            is_open: self.opened,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum GroupKind {
    /// Sequence starting at `tile` (e.g. `1m` represents `123m`).
    Shuntsu(Tile34),
    /// Triplet of `tile`.
    Koutsu(Tile34),
    /// Quad of `tile`.
    Kantsu(Tile34),
}

impl GroupKind {
    pub const fn base_tile(self) -> Tile34 {
        match self {
            GroupKind::Shuntsu(t) | GroupKind::Koutsu(t) | GroupKind::Kantsu(t) => t,
        }
    }

    pub const fn is_shuntsu(self) -> bool {
        matches!(self, GroupKind::Shuntsu(_))
    }

    pub const fn is_koutsu_or_kan(self) -> bool {
        matches!(self, GroupKind::Koutsu(_) | GroupKind::Kantsu(_))
    }

    pub const fn is_kan(self) -> bool {
        matches!(self, GroupKind::Kantsu(_))
    }

    /// True if any tile in this group is a terminal or honor.
    pub const fn has_yaochuu(self) -> bool {
        match self {
            GroupKind::Shuntsu(t) => matches!(t.number(), Some(1 | 7)),
            GroupKind::Koutsu(t) | GroupKind::Kantsu(t) => t.is_yaochuu(),
        }
    }

    /// True if any tile in this group is a 1 or 9 terminal (no honors).
    pub const fn has_terminal(self) -> bool {
        match self {
            GroupKind::Shuntsu(t) => matches!(t.number(), Some(1 | 7)),
            GroupKind::Koutsu(t) | GroupKind::Kantsu(t) => t.is_terminal(),
        }
    }

    pub const fn contains_tile(self, target: Tile34) -> bool {
        match self {
            GroupKind::Shuntsu(start) => {
                let s = start.raw();
                let x = target.raw();
                x >= s && x <= s + 2
            }
            GroupKind::Koutsu(t) | GroupKind::Kantsu(t) => t.raw() == target.raw(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Group {
    pub kind: GroupKind,
    pub is_open: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum WaitType {
    Ryanmen,
    Shanpon,
    Kanchan,
    Penchan,
    Tanki,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StandardDecomp {
    pub pair: Tile34,
    pub groups: [Group; 4],
    pub wait: WaitType,
    /// Index into `groups` that was completed by `win_tile`, or `None` for Tanki pair wait.
    pub win_group_idx: Option<usize>,
}

impl StandardDecomp {
    /// Whether `groups[idx]` counts as closed (Ankou / Ankan) for fu, Sanankou, and Suuankou.
    /// A closed triplet completed by Ron (Shanpon) is treated as OPEN for scoring.
    #[inline]
    pub fn is_group_closed_for_scoring(&self, idx: usize, is_tsumo: bool) -> bool {
        let g = self.groups[idx];
        if g.is_open {
            return false;
        }
        if !is_tsumo && self.wait == WaitType::Shanpon && self.win_group_idx == Some(idx) {
            return false;
        }
        true
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HandDecomp {
    Standard(StandardDecomp),
    Chiitoitsu { pairs: [Tile34; 7] },
    Kokushi { pair: Tile34, is_13_wait: bool },
}

fn extract_closed_groups(
    counts: &mut [u8; 34],
    start_idx: usize,
    need: usize,
    cur: &mut Vec<Group>,
    out: &mut Vec<Vec<Group>>,
) {
    if need == 0 {
        out.push(cur.clone());
        return;
    }
    let mut i = start_idx;
    while i < 34 && counts[i] == 0 {
        i += 1;
    }
    if i >= 34 {
        return;
    }

    // Try Koutsu
    if counts[i] >= 3 {
        counts[i] -= 3;
        cur.push(Group {
            kind: GroupKind::Koutsu(Tile34::from_raw_unchecked(i as u8)),
            is_open: false,
        });
        extract_closed_groups(counts, i, need - 1, cur, out);
        cur.pop();
        counts[i] += 3;
    }

    // Try Shuntsu (suited tiles 1..=7 only)
    if i < 27 && (i % 9) <= 6 && counts[i + 1] >= 1 && counts[i + 2] >= 1 {
        counts[i] -= 1;
        counts[i + 1] -= 1;
        counts[i + 2] -= 1;
        cur.push(Group {
            kind: GroupKind::Shuntsu(Tile34::from_raw_unchecked(i as u8)),
            is_open: false,
        });
        extract_closed_groups(counts, i, need - 1, cur, out);
        cur.pop();
        counts[i] += 1;
        counts[i + 1] += 1;
        counts[i + 2] += 1;
    }
}

fn classify_shuntsu_wait(start: Tile34, win: Tile34) -> WaitType {
    let offset = win.raw() - start.raw();
    let num = start.number().unwrap_or(1);
    match offset {
        1 => WaitType::Kanchan,
        0 => {
            if num == 7 {
                WaitType::Penchan
            } else {
                WaitType::Ryanmen
            }
        }
        2 => {
            if num == 1 {
                WaitType::Penchan
            } else {
                WaitType::Ryanmen
            }
        }
        _ => unreachable!(),
    }
}

/// Enumerate every valid decomposition & wait interpretation of a complete 14-tile hand
/// (enables exact High-Point Method / 高点法).
pub fn decompose_winning_hand(
    closed_counts: &[u8; 34],
    win_tile: Tile34,
    melds: &[Meld],
) -> Vec<HandDecomp> {
    let mut results = Vec::new();
    let need_closed = 4usize.saturating_sub(melds.len());
    let expected_closed_tiles = need_closed * 3 + 2;
    let total_closed: usize = closed_counts.iter().map(|&c| c as usize).sum();
    if total_closed != expected_closed_tiles || closed_counts[win_tile.index()] == 0 {
        return results;
    }

    // 1. Kokushi Musou (closed only)
    if melds.is_empty() {
        let mut all_present = true;
        let mut pair_tile = None;
        for &idx in &Tile34::YAOCHUU {
            match closed_counts[idx as usize] {
                0 => {
                    all_present = false;
                    break;
                }
                1 => {}
                2 => pair_tile = Some(Tile34::from_raw_unchecked(idx)),
                _ => {
                    all_present = false;
                    break;
                }
            }
        }
        if all_present {
            if let Some(pair) = pair_tile {
                results.push(HandDecomp::Kokushi {
                    pair,
                    is_13_wait: pair == win_tile,
                });
            }
        }
    }

    // 2. Chiitoitsu (closed only, 7 distinct pairs)
    if melds.is_empty() {
        let mut pairs_vec = Vec::with_capacity(7);
        let mut ok = true;
        for (i, &c) in closed_counts.iter().enumerate() {
            if c == 2 {
                pairs_vec.push(Tile34::from_raw_unchecked(i as u8));
            } else if c != 0 {
                ok = false;
                break;
            }
        }
        if ok && pairs_vec.len() == 7 {
            let pairs: [Tile34; 7] = pairs_vec.try_into().unwrap();
            results.push(HandDecomp::Chiitoitsu { pairs });
        }
    }

    // 3. Standard (4 groups + 1 pair)
    let fixed_groups: Vec<Group> = melds.iter().map(Meld::to_group).collect();
    let mut c = *closed_counts;

    for pair_idx in 0..34usize {
        if c[pair_idx] < 2 {
            continue;
        }
        let pair = Tile34::from_raw_unchecked(pair_idx as u8);
        c[pair_idx] -= 2;

        let mut group_sets = Vec::new();
        let mut cur = Vec::with_capacity(need_closed);
        extract_closed_groups(&mut c, 0, need_closed, &mut cur, &mut group_sets);
        c[pair_idx] += 2;

        for closed_groups in group_sets {
            let mut all_groups = Vec::with_capacity(4);
            all_groups.extend_from_slice(&closed_groups);
            all_groups.extend_from_slice(&fixed_groups);
            let groups: [Group; 4] = all_groups.try_into().unwrap();

            // Wait Option A: Tanki (win_tile completes the pair)
            if pair == win_tile {
                results.push(HandDecomp::Standard(StandardDecomp {
                    pair,
                    groups,
                    wait: WaitType::Tanki,
                    win_group_idx: None,
                }));
            }

            // Wait Option B: win_tile completes one of the closed groups
            for idx in 0..need_closed {
                let g = groups[idx];
                if !g.kind.contains_tile(win_tile) {
                    continue;
                }
                let wait = match g.kind {
                    GroupKind::Shuntsu(start) => classify_shuntsu_wait(start, win_tile),
                    GroupKind::Koutsu(_) => WaitType::Shanpon,
                    GroupKind::Kantsu(_) => continue,
                };
                results.push(HandDecomp::Standard(StandardDecomp {
                    pair,
                    groups,
                    wait,
                    win_group_idx: Some(idx),
                }));
            }
        }
    }

    results
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tile::{parse_hand_136, tiles_to_counts34};

    #[test]
    fn test_ambiguous_decomp_ryanpeikou_and_chiitoi() {
        // 112233m 445566p 99s -> both Standard (Ryanpeikou) AND Chiitoitsu!
        let tiles = parse_hand_136("112233m445566p99s").unwrap();
        let counts = tiles_to_counts34(&tiles);
        let decomps = decompose_winning_hand(&counts, "9s".parse().unwrap(), &[]);
        assert!(
            decomps
                .iter()
                .any(|d| matches!(d, HandDecomp::Chiitoitsu { .. }))
        );
        assert!(decomps.iter().any(|d| matches!(d, HandDecomp::Standard(_))));
    }

    #[test]
    fn test_kokushi_13_wait() {
        let tiles = parse_hand_136("19m19p19s12345677z").unwrap();
        let counts = tiles_to_counts34(&tiles);
        let d_13 = decompose_winning_hand(&counts, "C".parse().unwrap(), &[]);
        assert!(matches!(
            d_13[0],
            HandDecomp::Kokushi {
                is_13_wait: true,
                ..
            }
        ));
        let d_1 = decompose_winning_hand(&counts, "1m".parse().unwrap(), &[]);
        assert!(matches!(
            d_1[0],
            HandDecomp::Kokushi {
                is_13_wait: false,
                ..
            }
        ));
    }
}
