export type DayPhase = 'morning' | 'afternoon' | 'sunset' | 'night';

export function resolveDayPhase(hour: number): DayPhase {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 19) return 'sunset';
  return 'night';
}

/** Matching warm CSS sky backdrop shown immediately for zero-flash instant modal open. */
export function dayBackdropCss(phase: DayPhase): string {
  switch (phase) {
    case 'morning':
      return 'linear-gradient(180deg, #bfa68f 0%, #9b8f7e 55%, #3d352d 100%)';
    case 'afternoon':
      return 'linear-gradient(180deg, #b8baa8 0%, #9ca28e 55%, #3c3a32 100%)';
    case 'sunset':
      return 'linear-gradient(180deg, #c98d68 0%, #9e6e54 55%, #32251e 100%)';
    case 'night':
      return 'linear-gradient(180deg, #060914 0%, #0e1629 55%, #0c0b0e 100%)';
  }
}
