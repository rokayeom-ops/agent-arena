// Smart Korean particle (조사) helper based on final syllable batchim (받침)

export function hasBatchim(word) {
  if (!word) return false;
  const trimmed = String(word).trim().replace(/[\)\]】!?.…'"]+$/g, '');
  if (!trimmed) return false;
  const ch = trimmed.charCodeAt(trimmed.length - 1);
  // Hangul syllable block (가 ~ 힣)
  if (ch >= 0xac00 && ch <= 0xd7a3) {
    return ((ch - 0xac00) % 28) !== 0;
  }
  // Trailing digits (0,1,3,6,7,8 have batchim in Korean reading: 영/일/삼/육/칠/팔)
  const last = trimmed[trimmed.length - 1].toLowerCase();
  if ('013678'.includes(last)) return true;
  if ('2459'.includes(last)) return false;
  // Common English trailing letters with batchim reading (l, m, n, r -> ㄹ/ㅁ/ㄴ)
  if ('lmnr'.includes(last)) return true;
  return false;
}

export function josa(word, pair = '이/가') {
  const [withB, withoutB] = pair.split('/');
  return `${word}${hasBatchim(word) ? withB : withoutB}`;
}
