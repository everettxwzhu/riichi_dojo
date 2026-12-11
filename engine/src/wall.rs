use sha2::{Digest, Sha512};

use crate::tile::Tile136;

/// Standard 32-bit Mersenne Twister (bit-exact with Tenhou's `mt19937ar.c`).
#[derive(Debug, Clone)]
pub struct Mt19937 {
    mt: [u32; Self::N],
    index: usize,
}

impl Mt19937 {
    const N: usize = 624;
    const M: usize = 397;
    const MATRIX_A: u32 = 0x9908_b0df;
    const UPPER_MASK: u32 = 0x8000_0000;
    const LOWER_MASK: u32 = 0x7fff_ffff;

    pub fn from_seed(seed: u32) -> Self {
        let mut mt = [0u32; Self::N];
        mt[0] = seed;
        for i in 1..Self::N {
            mt[i] = 1_812_433_253u32
                .wrapping_mul(mt[i - 1] ^ (mt[i - 1] >> 30))
                .wrapping_add(i as u32);
        }
        Self { mt, index: Self::N }
    }

    pub fn from_seed_slice(init_key: &[u32]) -> Self {
        let mut rng = Self::from_seed(19_650_218);
        if init_key.is_empty() {
            return rng;
        }

        let mut i: usize = 1;
        let mut j: usize = 0;
        let mut k = Self::N.max(init_key.len());

        while k > 0 {
            let prev = rng.mt[i - 1];
            rng.mt[i] = (rng.mt[i] ^ ((prev ^ (prev >> 30)).wrapping_mul(1_664_525)))
                .wrapping_add(init_key[j])
                .wrapping_add(j as u32);
            i += 1;
            j += 1;
            if i >= Self::N {
                rng.mt[0] = rng.mt[Self::N - 1];
                i = 1;
            }
            if j >= init_key.len() {
                j = 0;
            }
            k -= 1;
        }

        for _ in 0..(Self::N - 1) {
            let prev = rng.mt[i - 1];
            rng.mt[i] = (rng.mt[i] ^ ((prev ^ (prev >> 30)).wrapping_mul(1_566_083_941)))
                .wrapping_sub(i as u32);
            i += 1;
            if i >= Self::N {
                rng.mt[0] = rng.mt[Self::N - 1];
                i = 1;
            }
        }

        rng.mt[0] = Self::UPPER_MASK;
        rng
    }

    fn twist(&mut self) {
        for i in 0..Self::N {
            let x =
                (self.mt[i] & Self::UPPER_MASK) | (self.mt[(i + 1) % Self::N] & Self::LOWER_MASK);
            let mut x_a = x >> 1;
            if x & 1 != 0 {
                x_a ^= Self::MATRIX_A;
            }
            self.mt[i] = self.mt[(i + Self::M) % Self::N] ^ x_a;
        }
        self.index = 0;
    }

    #[inline]
    pub fn next_u32(&mut self) -> u32 {
        if self.index >= Self::N {
            self.twist();
        }
        let mut y = self.mt[self.index];
        self.index += 1;

        y ^= y >> 11;
        y ^= (y << 7) & 0x9d2c_5680;
        y ^= (y << 15) & 0xefc6_0000;
        y ^= y >> 18;
        y
    }
}

fn seed_to_u32s(seed: &str) -> [u32; 16] {
    let digest = Sha512::digest(seed.as_bytes());
    std::array::from_fn(|i| {
        let b = i * 4;
        u32::from_le_bytes([digest[b], digest[b + 1], digest[b + 2], digest[b + 3]])
    })
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut s, "{b:02x}");
    }
    s
}

/// Deterministically roll the initial East dealer seat (0..=3) from a match seed.
pub fn roll_first_dealer(seed: &str) -> u8 {
    let key = seed_to_u32s(&format!("{seed}:first_dealer"));
    let mut rng = Mt19937::from_seed_slice(&key);
    (rng.next_u32() % 4) as u8
}

/// Pre-committed 136-tile wall.
///
/// Layout (disjoint regions, 14-tile dead wall invariant always preserved):
/// - `0..4`        : 4 rinshan tiles (drawn sequentially on Kan)
/// - `4,6,8,10,12` : 5 dora indicators
/// - `5,7,9,11,13` : 5 ura-dora indicators
/// - `14..136`     : 122 live wall tiles (`live_tail` decrements by 1 per rinshan draw)
#[derive(Debug, Clone)]
pub struct Wall {
    tiles: [Tile136; 136],
    dice: (u8, u8),
    commitment_hash: String,
    live_head: usize,
    live_tail: usize,
    rinshan_drawn: usize,
    dora_count: usize,
}

impl Wall {
    /// Tenhou-standard wall: MT19937 -> 9x SHA-512 whitening -> Fisher-Yates shuffle.
    pub fn from_seed(seed: &str, round_index: u32) -> Self {
        let key = seed_to_u32s(&format!("{seed}:kyoku:{round_index}"));
        let mut rng = Mt19937::from_seed_slice(&key);

        let mut rnd = [0u32; 144];
        for chunk in 0..9 {
            let mut src = [0u8; 128];
            for i in 0..32 {
                src[i * 4..i * 4 + 4].copy_from_slice(&rng.next_u32().to_le_bytes());
            }
            let digest = Sha512::digest(src);
            for i in 0..16 {
                let b = i * 4;
                rnd[chunk * 16 + i] =
                    u32::from_le_bytes([digest[b], digest[b + 1], digest[b + 2], digest[b + 3]]);
            }
        }

        let mut yama: [u8; 136] = std::array::from_fn(|i| i as u8);
        for i in 0..135 {
            let j = i + (rnd[i] as usize % (136 - i));
            yama.swap(i, j);
        }
        let dice = ((rnd[135] % 6 + 1) as u8, (rnd[136] % 6 + 1) as u8);
        Self::from_raw_tiles(yama, dice).expect("valid permutation")
    }

    /// Construct wall from an explicit 0..136 permutation (for replays & differential tests).
    pub fn from_raw_tiles(raw: [u8; 136], dice: (u8, u8)) -> Result<Self, String> {
        let mut seen = [false; 136];
        for &id in &raw {
            if id >= 136 {
                return Err(format!("wall tile out of range: {id}"));
            }
            if seen[id as usize] {
                return Err(format!("duplicate wall tile: {id}"));
            }
            seen[id as usize] = true;
        }
        let commitment_hash = bytes_to_hex(&Sha512::digest(raw));
        let tiles = std::array::from_fn(|i| Tile136::from_raw_unchecked(raw[i]));
        Ok(Self {
            tiles,
            dice,
            commitment_hash,
            live_head: 14,
            live_tail: 136,
            rinshan_drawn: 0,
            dora_count: 1,
        })
    }

    pub const fn dice(&self) -> (u8, u8) {
        self.dice
    }

    pub fn commitment_hash(&self) -> &str {
        &self.commitment_hash
    }

    pub fn raw_tiles(&self) -> [u8; 136] {
        std::array::from_fn(|i| self.tiles[i].raw())
    }

    #[inline]
    pub const fn live_remaining(&self) -> usize {
        self.live_tail - self.live_head
    }

    #[inline]
    pub const fn rinshan_count(&self) -> usize {
        self.rinshan_drawn
    }

    pub fn deal_hands(&mut self) -> Result<[[Tile136; 13]; 4], String> {
        if self.live_remaining() < 52 {
            return Err("not enough tiles in wall to deal 52 tiles".to_string());
        }
        Ok(std::array::from_fn(|_| {
            std::array::from_fn(|_| self.draw().expect("checked >= 52"))
        }))
    }

    #[inline]
    pub fn draw(&mut self) -> Option<Tile136> {
        if self.live_head >= self.live_tail {
            return None;
        }
        let tile = self.tiles[self.live_head];
        self.live_head += 1;
        Some(tile)
    }

    #[inline]
    pub fn draw_rinshan(&mut self) -> Option<Tile136> {
        if self.rinshan_drawn >= 4 || self.live_head >= self.live_tail {
            return None;
        }
        let tile = self.tiles[self.rinshan_drawn];
        self.rinshan_drawn += 1;
        self.live_tail -= 1;
        Some(tile)
    }

    pub fn reveal_new_dora(&mut self) -> Option<Tile136> {
        if self.dora_count >= 5 {
            return None;
        }
        let idx = 4 + self.dora_count * 2;
        self.dora_count += 1;
        Some(self.tiles[idx])
    }

    pub fn dora_indicators(&self) -> Vec<Tile136> {
        (0..self.dora_count)
            .map(|i| self.tiles[4 + i * 2])
            .collect()
    }

    pub fn ura_dora_indicators(&self) -> Vec<Tile136> {
        (0..self.dora_count)
            .map(|i| self.tiles[5 + i * 2])
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_mt19937_official_vector() {
        let mut rng = Mt19937::from_seed_slice(&[0x123, 0x234, 0x345, 0x456]);
        assert_eq!(rng.next_u32(), 1_067_595_299);
        assert_eq!(rng.next_u32(), 955_945_823);
        assert_eq!(rng.next_u32(), 477_289_528);
    }

    #[test]
    fn test_wall_conservation_and_determinism() {
        let mut w1 = Wall::from_seed("alpha", 0);
        let w2 = Wall::from_seed("alpha", 0);
        assert_eq!(w1.raw_tiles(), w2.raw_tiles());
        assert_eq!(w1.commitment_hash(), w2.commitment_hash());

        let hands = w1.deal_hands().unwrap();
        assert_eq!(w1.live_remaining(), 70);

        let mut seen = [false; 136];
        for h in &hands {
            for t in h {
                assert!(!seen[t.raw() as usize]);
                seen[t.raw() as usize] = true;
            }
        }
        for _ in 0..2 {
            let r = w1.draw_rinshan().unwrap();
            assert!(!seen[r.raw() as usize]);
            seen[r.raw() as usize] = true;
        }
        assert_eq!(w1.live_remaining(), 68);
        while let Some(t) = w1.draw() {
            assert!(!seen[t.raw() as usize]);
            seen[t.raw() as usize] = true;
        }
        assert_eq!(seen.iter().filter(|&&b| b).count(), 122);
    }
}
