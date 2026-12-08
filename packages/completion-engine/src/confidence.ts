import type { CompletionSignal } from '@dev2linkedin/shared-types';

const STRENGTH_WEIGHTS: Record<CompletionSignal['strength'], number> = {
  strong: 75,
  medium: 35,
  weak: 10,
};

export interface ConfidenceEvaluation {
  score: number;
  hasNonWeakSignal: boolean;
  isComplete: boolean;
  reason: string;
}

export class CompletionConfidenceService {
  public evaluate(signals: CompletionSignal[], threshold = 70): ConfidenceEvaluation {
    if (signals.length === 0) {
      return {
        score: 0,
        hasNonWeakSignal: false,
        isComplete: false,
        reason: 'No completion signals provided.',
      };
    }

    const hasNonWeakSignal = signals.some((s) => s.strength === 'strong' || s.strength === 'medium');
    if (!hasNonWeakSignal) {
      return {
        score: Math.min(25, signals.length * STRENGTH_WEIGHTS.weak),
        hasNonWeakSignal: false,
        isComplete: false,
        reason: 'Weak signals alone (e.g. IDE inactivity) cannot mark a project complete.',
      };
    }

    const rawScore = signals.reduce((sum, s) => sum + STRENGTH_WEIGHTS[s.strength], 0);
    const score = Math.min(100, rawScore);
    const isComplete = score >= threshold;

    return {
      score,
      hasNonWeakSignal: true,
      isComplete,
      reason: isComplete
        ? `Confidence ${score}% meets threshold (${threshold}%).`
        : `Confidence ${score}% is below threshold (${threshold}%).`,
    };
  }
}
