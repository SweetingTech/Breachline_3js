import { CORE_STATS, SELL_REFUND, investedCost } from '../data/towers';
import type { TowerKind } from './types';

/** Resource ledger: credits (construction), munitions (ammunition), processing (directive capacity). */
export class Economy {
  credits: number;
  munitions: number;
  earned = 0;
  spent = 0;

  constructor(credits: number, munitions: number) {
    this.credits = credits;
    this.munitions = munitions;
  }

  canAfford(cost: number): boolean {
    return this.credits >= cost;
  }

  spend(cost: number): boolean {
    if (this.credits < cost) return false;
    this.credits -= cost;
    this.spent += cost;
    return true;
  }

  earn(amount: number): void {
    this.credits += amount;
    this.earned += amount;
  }

  /** Draws munitions for a shot; returns false (and draws nothing) when depleted. */
  draw(amount: number): boolean {
    if (amount <= 0) return true;
    if (this.munitions < amount) return false;
    this.munitions -= amount;
    return true;
  }

  supply(amount: number): void {
    this.munitions = Math.min(MUNITIONS_CAP, this.munitions + amount);
  }
}

export const MUNITIONS_CAP = 1200;

export const waveClearBonus = (waveNumber: number): number => 40 + waveNumber * 6;
export const waveResupply = (waveNumber: number): number => 60 + waveNumber * 8;
export const sellValue = (kind: TowerKind, level: number): number => Math.floor(investedCost(kind, level) * SELL_REFUND);

/** Processing capacity available for advanced directives. */
export function processingCapacity(overwatchCompute: number[]): number {
  return CORE_STATS.compute + overwatchCompute.reduce((a, b) => a + b, 0);
}
