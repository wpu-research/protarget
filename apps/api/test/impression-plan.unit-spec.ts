import {
  applyMultiplier, averageMultiplier, buildImpressionPlan, checkMultiplier, cpmOf, deliveryPct, isValidMultiplier,
  plannedImpressions, playoutProgress, remainingOrExcess, requiredPlayouts, targetImpressionsFromBudget,
} from '@protarget/shared';

describe('impression plan calculations', () => {
  it('requiredPlayouts = ceil(target / multiplier)', () => {
    expect(requiredPlayouts(1_000_000, '1.25')).toBe(800_000);
    expect(requiredPlayouts(100, '3')).toBe(34);
    expect(requiredPlayouts('1000', '0.1')).toBe(10_000);   // no float drift (1000 / 0.1)
    expect(requiredPlayouts(10n, '5')).toBe(2);
    expect(requiredPlayouts(0, '2')).toBe(0);
    expect(requiredPlayouts(1, '5')).toBe(1);
  });
  it('plannedImpressions = playouts × multiplier, remainingOrExcess = planned − target', () => {
    const playouts = requiredPlayouts(100, '3');
    expect(plannedImpressions(playouts, '3')).toBe(102);
    expect(remainingOrExcess(102, 100)).toBe(2);       // excess
    expect(remainingOrExcess(plannedImpressions(30, '3'), 100)).toBe(-10); // shortfall
    expect(plannedImpressions(3, '1.2345')).toBe(3.7035);
    expect(remainingOrExcess(plannedImpressions(80, '1.25'), 100)).toBe(0);
  });
  it('rejects a non-positive or malformed multiplier in calculations', () => {
    expect(() => requiredPlayouts(100, '0')).toThrow(RangeError);
    expect(() => requiredPlayouts(100, '-1')).toThrow(RangeError);
    expect(() => requiredPlayouts(100, '1e2')).toThrow(RangeError);
    expect(() => requiredPlayouts(-1, '1')).toThrow(RangeError);
  });
  it('deliveryPct = delivered / target × 100, guarded for target 0', () => {
    expect(deliveryPct(50, 200)).toBe(25);
    expect(deliveryPct(1, 3)).toBe(33.3);
    expect(deliveryPct(250, 200)).toBe(125);
    expect(deliveryPct(10, 0)).toBeNull();
    expect(deliveryPct(10, null)).toBeNull();
    expect(deliveryPct(0, 100)).toBe(0);
  });
  it('cpmOf guards zero impressions', () => {
    expect(cpmOf(500, 100_000)).toBe(5);
    expect(cpmOf(500, 0)).toBeNull();
  });
});

describe('multiplier validation (> 0, no upper bound)', () => {
  it.each(['0.0001', '1', '1.2500', '4.9999', '5', '5.0000', '5.0001', '6', '102', '99999999.9999'])('accepts %s', value => {
    expect(isValidMultiplier(value)).toBe(true);
  });
  it.each([
    ['0', 'NOT_POSITIVE'], ['0.0000', 'NOT_POSITIVE'], ['0.00001', 'NOT_POSITIVE'],
    ['1.00001', 'TOO_PRECISE'], ['5.00001', 'TOO_PRECISE'], ['1.23456', 'TOO_PRECISE'],
    ['100000000', 'TOO_LARGE'], ['-1', 'NOT_A_NUMBER'], ['1e2', 'NOT_A_NUMBER'], ['abc', 'NOT_A_NUMBER'], ['', 'EMPTY'],
  ])('rejects %j as %s', (value, reason) => {
    expect(checkMultiplier(value)).toEqual({ ok: false, reason });
  });
  it('rejects null / undefined as empty', () => {
    expect(checkMultiplier(null)).toEqual({ ok: false, reason: 'EMPTY' });
    expect(checkMultiplier(undefined)).toEqual({ ok: false, reason: 'EMPTY' });
  });
});

describe('applyMultiplier (raw volume x campaign multiplier)', () => {
  it('BigInt scaled, no float drift, 102 accepted', () => {
    expect(applyMultiplier(10, '102')).toBe('1020');
    expect(applyMultiplier('250', '2.5')).toBe('625');
    expect(applyMultiplier('40.25', '2.5')).toBe('100.625');
    expect(applyMultiplier(3, '0.1')).toBe('0.3');
    expect(applyMultiplier('9007199254740993', '1')).toBe('9007199254740993');
    expect(applyMultiplier(0, '3')).toBe('0');
  });
  it('rejects negative / malformed volume and non-positive multiplier', () => {
    expect(() => applyMultiplier(-1, '2')).toThrow(RangeError);
    expect(() => applyMultiplier(5, '0')).toThrow(RangeError);
  });
});

describe('buildImpressionPlan', () => {
  const base = { pricingModel: 'CPM' as const, unitPrice: '4.5000', contractedAmount: null, budget: null, currency: 'TRY' };
  it('uses the campaign multiplier when set (no upper bound) and shows the screen average only as a suggestion', () => {
    const plan = buildImpressionPlan({ ...base, targetImpressions: 10_200, screenMultipliers: ['1.0000', '2.0000', null], campaignMultiplier: '102.0000' })!;
    expect(plan).toMatchObject({ multiplier: '102.0000', multiplierSource: 'CAMPAIGN', suggestedMultiplier: '1.5000', requiredPlayouts: '100', incomplete: false });
    const suggestedOnly = buildImpressionPlan({ ...base, targetImpressions: 1500, screenMultipliers: ['1.0000', '2.0000'] })!;
    expect(suggestedOnly).toMatchObject({ multiplier: '1.5000', multiplierSource: 'SUGGESTED', suggestedMultiplier: '1.5000' });
    expect(buildImpressionPlan({ ...base, targetImpressions: 1500, screenMultipliers: [null], campaignMultiplier: '3' })).toMatchObject({ multiplier: '3', multiplierSource: 'CAMPAIGN', suggestedMultiplier: null });
  });
  it('rejects hex / binary / padded / unsafe targets with null', () => {
    for (const targetImpressions of ['0x10', '0b101', '0o7', ' 5', '1e3', '1.5', '-5', 2 ** 53, 1.5]) {
      expect(buildImpressionPlan({ ...base, targetImpressions, screenMultipliers: ['1.0000'] })).toBeNull();
    }
    expect(buildImpressionPlan({ ...base, targetImpressions: '1000', screenMultipliers: ['1.0000'] })).not.toBeNull();
  });
  it('uses the simple average of known screen multipliers and reports missing screens', () => {
    const plan = buildImpressionPlan({ ...base, targetImpressions: 1_000_000n, screenMultipliers: ['1.0000', '2.0000', null] })!;
    expect(plan).toMatchObject({ multiplier: '1.5000', screensWithMultiplier: 2, screensWithoutMultiplier: 1, multiplierVaries: true,
      requiredPlayouts: '666667', cpm: '4.50', cpmSource: 'UNIT_PRICE', currency: 'TRY' });
    expect(Number(plan.plannedImpressions)).toBeGreaterThanOrEqual(1_000_000);
    expect(Number(plan.remainingOrExcess)).toBeGreaterThanOrEqual(0);
  });
  it('derives CPM from the contracted amount or budget for non-CPM pricing', () => {
    const plan = buildImpressionPlan({ ...base, pricingModel: 'FIXED', unitPrice: null, contractedAmount: '5000.0000',
      targetImpressions: 1_000_000, screenMultipliers: ['1.0000'] })!;
    expect(plan).toMatchObject({ cpm: '5.00', cpmSource: 'DERIVED', multiplierVaries: false, requiredPlayouts: '1000000', remainingOrExcess: '0' });
  });
  it('returns null (no invented numbers) without a target or any multiplier', () => {
    expect(buildImpressionPlan({ ...base, targetImpressions: null, screenMultipliers: ['1.0000'] })).toBeNull();
    expect(buildImpressionPlan({ ...base, targetImpressions: 0, screenMultipliers: ['1.0000'] })).toBeNull();
    expect(buildImpressionPlan({ ...base, targetImpressions: 1000, screenMultipliers: [null, null] })).toBeNull();
  });
  it('flags the plan incomplete when any screen lacks a multiplier', () => {
    expect(buildImpressionPlan({ ...base, targetImpressions: 1000, screenMultipliers: ['1.0000', null] })).toMatchObject({ incomplete: true, screensWithoutMultiplier: 1 });
    expect(buildImpressionPlan({ ...base, targetImpressions: 1000, screenMultipliers: ['1.0000', '2.0000'] })).toMatchObject({ incomplete: false });
  });
  it('invalid target is null (not a 500) and big targets keep full precision', () => {
    expect(buildImpressionPlan({ ...base, targetImpressions: 'abc', screenMultipliers: ['1.0000'] })).toBeNull();
    expect(buildImpressionPlan({ ...base, targetImpressions: '1.5', screenMultipliers: ['1.0000'] })).toBeNull();
    const plan = buildImpressionPlan({ ...base, targetImpressions: '9007199254740993', screenMultipliers: ['1.0000'] })!;
    expect(plan).toMatchObject({ targetImpressions: '9007199254740993', requiredPlayouts: '9007199254740993', plannedImpressions: '9007199254740993', remainingOrExcess: '0' });
  });
  it('averageMultiplier rounds half up to 4 decimals', () => {
    expect(averageMultiplier(['1.0000', '1.0001'])).toBe('1.0001');
    expect(averageMultiplier([])).toBeNull();
  });
});

describe('portal safety', () => {
  it('multiplier-bearing fields exist only on the admin campaign DTO, not on portal/report types', async () => {
    const { readFileSync } = await import('node:fs');
    const portalFiles = ['src/modules/portal/portal.controller.ts', 'src/modules/catalog/catalog.service.ts', 'src/modules/organizations/organizations.service.ts'];
    for (const file of portalFiles) expect(readFileSync(`${__dirname}/../${file}`, 'utf8')).not.toMatch(/impressionPlan|currentMultiplier|multiplierProfile/);
    const controller = readFileSync(`${__dirname}/../src/modules/campaigns/campaigns.controller.ts`, 'utf8');
    const routes = controller.split('\n').filter(line => /@(Get|Post|Patch)\(/.test(line));
    expect(routes.length).toBeGreaterThan(0);
    for (const line of routes) expect(line).toContain('@Roles(Role.ADMIN)');
  });
});

describe('playoutProgress (delivered vs plan)', () => {
  it('gives % (half-up, 1 decimal) and signed remaining/excess against required playouts', () => {
    expect(playoutProgress(250, 1000)).toEqual({ pct: 25, remainingOrExcess: '-750' });
    expect(playoutProgress(1200, '1000')).toEqual({ pct: 120, remainingOrExcess: '200' });
    expect(playoutProgress(1, 3)).toEqual({ pct: 33.3, remainingOrExcess: '-2' });
    expect(playoutProgress(0, 800_000)).toEqual({ pct: 0, remainingOrExcess: '-800000' });
  });
  it('has no % when nothing is required and never loses precision on large numbers', () => {
    expect(playoutProgress(5, 0)).toEqual({ pct: null, remainingOrExcess: '5' });
    expect(playoutProgress(9_007_199_254_740_993n, 9_007_199_254_740_993n)).toEqual({ pct: 100, remainingOrExcess: '0' });
  });
});

describe('targetImpressionsFromBudget (budget / CPM x 1000, rounded up)', () => {
  it('computes the committed impressions', () => {
    expect(targetImpressionsFromBudget('200000', '1200')).toBe('166667');
    expect(targetImpressionsFromBudget('120000', '1200')).toBe('100000');
    expect(targetImpressionsFromBudget('1000.50', '2.25')).toBe('444667');
  });
  it('returns null for missing or invalid input', () => {
    for (const [b, c] of [[null, '1200'], ['200000', null], ['200000', '0'], ['abc', '1200'], ['0', '1200']] as const)
      expect(targetImpressionsFromBudget(b, c)).toBeNull();
  });
});
