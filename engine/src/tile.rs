use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

/// Suit of a mahjong tile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Suit {
    Man,
    Pin,
    Sou,
    Honor,
}

/// Seat / round wind (East=0, South=1, West=2, North=3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum Wind {
    East = 0,
    South = 1,
    West = 2,
    North = 3,
}

impl Wind {
    pub const fn from_u8(v: u8) -> Self {
        match v % 4 {
            0 => Wind::East,
            1 => Wind::South,
            2 => Wind::West,
            _ => Wind::North,
        }
    }

    pub const fn next(self) -> Self {
        Self::from_u8(self as u8 + 1)
    }

    pub const fn to_tile34(self) -> Tile34 {
        Tile34(27 + self as u8)
    }

    pub const fn mjai_str(self) -> &'static str {
        match self {
            Wind::East => "E",
            Wind::South => "S",
            Wind::West => "W",
            Wind::North => "N",
        }
    }
}

/// 34-tile kind encoding (0..=33). Zero-cost newtype over `u8`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct Tile34(u8);

impl Tile34 {
    pub const COUNT: usize = 34;

    pub const YAOCHUU: [u8; 13] = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

    pub fn new(id: u8) -> Result<Self, String> {
        if id >= 34 {
            return Err(format!("invalid Tile34 id: {id}"));
        }
        Ok(Self(id))
    }

    #[inline]
    pub const fn from_raw_unchecked(id: u8) -> Self {
        Self(id)
    }

    #[inline]
    pub const fn raw(self) -> u8 {
        self.0
    }

    #[inline]
    pub const fn index(self) -> usize {
        self.0 as usize
    }

    #[inline]
    pub const fn suit(self) -> Suit {
        match self.0 {
            0..=8 => Suit::Man,
            9..=17 => Suit::Pin,
            18..=26 => Suit::Sou,
            _ => Suit::Honor,
        }
    }

    /// 1..=9 for suited tiles, `None` for honors.
    #[inline]
    pub const fn number(self) -> Option<u8> {
        if self.0 < 27 {
            Some((self.0 % 9) + 1)
        } else {
            None
        }
    }

    #[inline]
    pub const fn is_honor(self) -> bool {
        self.0 >= 27
    }

    #[inline]
    pub const fn is_terminal(self) -> bool {
        matches!(self.number(), Some(1 | 9))
    }

    #[inline]
    pub const fn is_yaochuu(self) -> bool {
        self.is_honor() || self.is_terminal()
    }

    #[inline]
    pub const fn is_simple(self) -> bool {
        !self.is_yaochuu()
    }

    #[inline]
    pub const fn is_wind(self) -> bool {
        matches!(self.0, 27..=30)
    }

    #[inline]
    pub const fn is_dragon(self) -> bool {
        matches!(self.0, 31..=33)
    }

    /// Green tiles for Ryuuiisou (2s, 3s, 4s, 6s, 8s, Hatsu).
    #[inline]
    pub const fn is_green(self) -> bool {
        matches!(self.0, 19 | 20 | 21 | 23 | 25 | 32)
    }

    #[inline]
    pub const fn dora_from_indicator(self) -> Self {
        let next = match self.0 {
            0..=7 => self.0 + 1,
            8 => 0,
            9..=16 => self.0 + 1,
            17 => 9,
            18..=25 => self.0 + 1,
            26 => 18,
            27..=29 => self.0 + 1,
            30 => 27,
            31..=32 => self.0 + 1,
            _ => 31,
        };
        Self(next)
    }
}

impl fmt::Display for Tile34 {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.0 {
            0..=8 => write!(f, "{}m", self.0 + 1),
            9..=17 => write!(f, "{}p", self.0 - 9 + 1),
            18..=26 => write!(f, "{}s", self.0 - 18 + 1),
            27 => write!(f, "E"),
            28 => write!(f, "S"),
            29 => write!(f, "W"),
            30 => write!(f, "N"),
            31 => write!(f, "P"),
            32 => write!(f, "F"),
            33 => write!(f, "C"),
            _ => unreachable!(),
        }
    }
}

impl FromStr for Tile34 {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let id = match s {
            "E" => 27,
            "S" => 28,
            "W" => 29,
            "N" => 30,
            "P" => 31,
            "F" => 32,
            "C" => 33,
            "0m" | "5mr" => 4,
            "0p" | "5pr" => 13,
            "0s" | "5sr" => 22,
            _ => {
                let bytes = s.as_bytes();
                if bytes.len() != 2 || !(b'1'..=b'9').contains(&bytes[0]) {
                    return Err(format!("invalid tile string: {s}"));
                }
                let num = bytes[0] - b'1';
                match bytes[1] {
                    b'm' => num,
                    b'p' => 9 + num,
                    b's' => 18 + num,
                    _ => return Err(format!("invalid tile suit: {s}")),
                }
            }
        };
        Ok(Self(id))
    }
}

/// 136-tile physical instance encoding (0..=135). Red fives are 16 (5mr), 52 (5pr), 88 (5sr).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct Tile136(u8);

impl Tile136 {
    pub const AKA_5M: u8 = 16;
    pub const AKA_5P: u8 = 52;
    pub const AKA_5S: u8 = 88;

    pub fn new(id: u8) -> Result<Self, String> {
        if id >= 136 {
            return Err(format!("invalid Tile136 id: {id}"));
        }
        Ok(Self(id))
    }

    #[inline]
    pub const fn from_raw_unchecked(id: u8) -> Self {
        Self(id)
    }

    #[inline]
    pub const fn raw(self) -> u8 {
        self.0
    }

    #[inline]
    pub const fn to_34(self) -> Tile34 {
        Tile34(self.0 / 4)
    }

    #[inline]
    pub const fn is_aka(self) -> bool {
        matches!(self.0, Self::AKA_5M | Self::AKA_5P | Self::AKA_5S)
    }
}

impl fmt::Display for Tile136 {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.0 {
            Self::AKA_5M => write!(f, "5mr"),
            Self::AKA_5P => write!(f, "5pr"),
            Self::AKA_5S => write!(f, "5sr"),
            _ => write!(f, "{}", self.to_34()),
        }
    }
}

impl FromStr for Tile136 {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "5mr" | "0m" => Ok(Self(Self::AKA_5M)),
            "5pr" | "0p" => Ok(Self(Self::AKA_5P)),
            "5sr" | "0s" => Ok(Self(Self::AKA_5S)),
            "5m" => Ok(Self(17)),
            "5p" => Ok(Self(53)),
            "5s" => Ok(Self(89)),
            _ => {
                let t34 = Tile34::from_str(s)?;
                Ok(Self(t34.raw() * 4))
            }
        }
    }
}

/// Convert a slice of `Tile136` to a 34-element frequency histogram on the stack.
#[inline]
pub fn tiles_to_counts34(tiles: &[Tile136]) -> [u8; 34] {
    let mut counts = [0u8; 34];
    for &t in tiles {
        counts[t.to_34().index()] += 1;
    }
    counts
}

/// Parse compact hand notation (e.g. `"123m456p789s1122z"`, `"0m"` for red 5m) into `Tile136`s.
pub fn parse_hand_136(spec: &str) -> Result<Vec<Tile136>, String> {
    let mut used = [false; 136];
    let mut digits: Vec<u8> = Vec::new();
    let mut out = Vec::new();

    for ch in spec.chars() {
        if ch.is_whitespace() {
            continue;
        }
        if let Some(d) = ch.to_digit(10) {
            digits.push(d as u8);
            continue;
        }
        let suit_offset: u8 = match ch {
            'm' => 0,
            'p' => 9,
            's' => 18,
            'z' => 27,
            _ => return Err(format!("unexpected char '{ch}' in hand spec '{spec}'")),
        };
        for &d in &digits {
            let tid = if d == 0 {
                if suit_offset == 27 {
                    return Err("invalid '0z' tile".to_string());
                }
                match suit_offset {
                    0 => Tile136::AKA_5M,
                    9 => Tile136::AKA_5P,
                    _ => Tile136::AKA_5S,
                }
            } else {
                let max_d = if suit_offset == 27 { 7 } else { 9 };
                if d > max_d {
                    return Err(format!("digit {d} out of range for suit '{ch}'"));
                }
                let t34 = suit_offset + (d - 1);
                let start_copy = if d == 5 && suit_offset < 27 { 1 } else { 0 };
                let mut found = None;
                for copy in start_copy..4 {
                    let cand = t34 * 4 + copy;
                    if !used[cand as usize] {
                        found = Some(cand);
                        break;
                    }
                }
                if found.is_none() && start_copy == 1 && !used[(t34 * 4) as usize] {
                    found = Some(t34 * 4);
                }
                found.ok_or_else(|| format!("more than 4 copies of {d}{ch}"))?
            };
            if used[tid as usize] {
                return Err(format!("duplicate physical tile {tid}"));
            }
            used[tid as usize] = true;
            out.push(Tile136::from_raw_unchecked(tid));
        }
        digits.clear();
    }
    if !digits.is_empty() {
        return Err(format!("trailing digits without suit in '{spec}'"));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tile34_and_dora() {
        let m1: Tile34 = "1m".parse().unwrap();
        let m9: Tile34 = "9m".parse().unwrap();
        let n: Tile34 = "N".parse().unwrap();
        let c: Tile34 = "C".parse().unwrap();

        assert!(m1.is_terminal() && m1.is_yaochuu() && !m1.is_simple());
        assert_eq!(m9.dora_from_indicator().to_string(), "1m");
        assert_eq!(n.dora_from_indicator().to_string(), "E");
        assert_eq!(c.dora_from_indicator().to_string(), "P");
    }

    #[test]
    fn test_aka_and_hand_parser() {
        let aka: Tile136 = "5mr".parse().unwrap();
        let norm: Tile136 = "5m".parse().unwrap();
        assert!(aka.is_aka() && !norm.is_aka());
        assert_eq!(aka.to_34(), norm.to_34());

        let hand = parse_hand_136("123m406p789s1122z").unwrap();
        assert_eq!(hand.len(), 13);
        assert!(hand.iter().any(|t| t.raw() == Tile136::AKA_5P));
    }
}
