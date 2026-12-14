import type { LedgerRecord } from "../contracts";

export let ephemeral = false;
export const EPHEMERAL_LEDGER_CAPACITY = 5_000;
let memoryRecords: LedgerRecord[] = [];

export function useEphemeral(records: LedgerRecord[]): void {
  ephemeral = true;
  memoryRecords = structuredClone(records);
}

export function readMemory(): LedgerRecord[] {
  return structuredClone(memoryRecords);
}

/** True unless the in-memory ledger cannot take `count` more records. */
export function hasCapacityFor(count: number): boolean {
  return !ephemeral || memoryRecords.length + count <= EPHEMERAL_LEDGER_CAPACITY;
}

export function appendMemory(record: LedgerRecord): void {
  if (memoryRecords.length >= EPHEMERAL_LEDGER_CAPACITY) {
    throw new Error(`ledger capacity reached (${EPHEMERAL_LEDGER_CAPACITY} records)`);
  }
  memoryRecords.push(structuredClone(record));
}

export function resetMemory(): void {
  memoryRecords = [];
}

export function replaceMemoryRecord(seq: number, record: LedgerRecord): void {
  const index = memoryRecords.findIndex((candidate) => candidate.seq === seq);
  if (index === -1) throw new Error(`Ledger record ${seq} does not exist`);
  memoryRecords[index] = structuredClone(record);
}
