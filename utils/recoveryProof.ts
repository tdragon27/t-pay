export interface RecoveryProof {
  positions: number[];
  answers: string[];
  passphrase?: string;
}

export function chooseRecoveryPositions(wordCount: number): number[] {
  if (![12, 15, 18, 21, 24].includes(wordCount)) throw new Error('Invalid recovery phrase length.');
  const positions = new Set<number>();
  // Rejection sampling avoids modulo bias and never falls back to Math.random.
  while (positions.size < 4) {
    const byte = globalThis.crypto.getRandomValues(new Uint8Array(1))[0];
    if (byte < 256 - (256 % wordCount)) positions.add(byte % wordCount);
  }
  return [...positions].sort((a, b) => a - b);
}

export function matchesRecoveryProof(mnemonic: string, proof: RecoveryProof): boolean {
  const words = mnemonic.trim().toLowerCase().split(/\s+/);
  return proof.positions.length === 4 && proof.answers.length === 4 &&
    new Set(proof.positions).size === 4 && proof.positions.every((position, index) =>
      Number.isInteger(position) && position >= 0 && position < words.length &&
      proof.answers[index].trim().toLowerCase() === words[position]);
}

export function matchesExpectedAddress(actual: string, expected: string): boolean {
  return /^0x[0-9a-f]{40}$/i.test(expected.trim()) && actual.toLowerCase() === expected.trim().toLowerCase();
}
