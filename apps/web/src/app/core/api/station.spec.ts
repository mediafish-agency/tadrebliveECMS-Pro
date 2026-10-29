import { describe, expect, it } from 'vitest';
import { ACC_STATION_HEADER, ACC_STATION_POS } from '@ecms/shared';
import { stationHeaders } from './station';

describe('the station header', () => {
  it('only from the reception screen', () => {
    expect(stationHeaders('/pos')).toEqual({ [ACC_STATION_HEADER]: ACC_STATION_POS });
    expect(stationHeaders('/pos/')).toEqual({ 'x-ecms-station': 'pos' });
    for (const p of ['/', '/m/payment', '/position', '/kiosk', '/accounting/settings', '/m/pos']) expect(stationHeaders(p), p).toEqual({});
  });
});
