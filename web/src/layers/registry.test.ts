import { describe, expect, it } from 'vitest';
import { groupLayers, resolveUrl, seasonLabel, type RegistryLayer } from './registry';

describe('layer registry', () => {
  it('resolves tile, relative and absolute URLs', () => {
    expect(resolveUrl('${TILES}/atmo/marci/x.pmtiles', '/', 'http://t:8787')).toBe('http://t:8787/atmo/marci/x.pmtiles');
    expect(resolveUrl('data/atmo/x.json', '/app/')).toBe('/app/data/atmo/x.json');
    expect(resolveUrl('https://a.b/c', '/')).toBe('https://a.b/c');
  });
  it('labels seasons by solar longitude', () => {
    expect(seasonLabel(0)).toBe('N spring');
    expect(seasonLabel(205)).toBe('N autumn');
    expect(seasonLabel(-10)).toBe('N winter');
  });
  it('orders groups Surface … Atmosphere, Missions, unknown last', () => {
    const l = (id: string, group: string) => ({ id, group }) as RegistryLayer;
    expect(groupLayers([l('a', 'Missions'), l('b', 'Zzz'), l('c', 'Hazards'), l('d', 'Atmosphere')]).map((g) => g[0]))
      .toEqual(['Hazards', 'Atmosphere', 'Missions', 'Zzz']);
  });
});
