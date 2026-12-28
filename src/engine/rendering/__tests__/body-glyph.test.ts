/* eslint-disable dot-notation */

import { BODY_GLYPH_SLOTS, BODY_GLYPH_WORDS, BodyGlyph, bodyGlyphFor, packBodyGlyphs } from '@app/engine/rendering/body-glyph';
import { createBodyGlyphLookupGlsl, createDotStyleGlsl } from '@app/engine/rendering/dots-shaders-base';
import { SettingsManager } from '@app/settings/settings';
import { SpaceObjectType } from '@ootk/src/main';

/** Reads a slot back out of the packed words, mirroring `ktBodyGlyphAt` in the shader. */
const unpack = (words: Int32Array, slot: number): number => (words[slot >> 3] >> ((slot & 7) * 4)) & 15;

describe('bodyGlyphFor', () => {
  it('gives each kind of planet its own glyph', () => {
    expect(bodyGlyphFor(SpaceObjectType.TERRESTRIAL_PLANET, 'Mars')).toBe(BodyGlyph.Terrestrial);
    expect(bodyGlyphFor(SpaceObjectType.GAS_GIANT, 'Jupiter')).toBe(BodyGlyph.GasGiant);
    expect(bodyGlyphFor(SpaceObjectType.ICE_GIANT, 'Neptune')).toBe(BodyGlyph.IceGiant);
    expect(bodyGlyphFor(SpaceObjectType.ICE_GIANT, 'Uranus')).toBe(BodyGlyph.IceGiant);
  });

  it('reserves the ringed glyph for Saturn, not every gas giant', () => {
    expect(bodyGlyphFor(SpaceObjectType.GAS_GIANT, 'Saturn')).toBe(BodyGlyph.Ringed);
    expect(bodyGlyphFor(SpaceObjectType.GAS_GIANT, 'Jupiter')).not.toBe(BodyGlyph.Ringed);
  });

  it('separates the small bodies from the planets', () => {
    expect(bodyGlyphFor(SpaceObjectType.DWARF_PLANET, 'Pluto')).toBe(BodyGlyph.DwarfPlanet);
    expect(bodyGlyphFor(SpaceObjectType.MOON, 'Ganymede')).toBe(BodyGlyph.Moon);
    expect(bodyGlyphFor(SpaceObjectType.ASTEROID, 'Vesta')).toBe(BodyGlyph.Asteroid);
  });

  it('treats anything that is not a celestial type as a spacecraft', () => {
    // The deep-space probes share the body dot block but carry ordinary satellite types
    expect(bodyGlyphFor(SpaceObjectType.PAYLOAD, 'Voyager 1')).toBe(BodyGlyph.Spacecraft);
    expect(bodyGlyphFor(SpaceObjectType.UNKNOWN, 'Pioneer 10')).toBe(BodyGlyph.Spacecraft);
  });
});

describe('packBodyGlyphs', () => {
  it('round-trips every glyph through the four-bit packing the shader unpacks', () => {
    const glyphs = [
      BodyGlyph.Terrestrial,
      BodyGlyph.GasGiant,
      BodyGlyph.IceGiant,
      BodyGlyph.Ringed,
      BodyGlyph.DwarfPlanet,
      BodyGlyph.Moon,
      BodyGlyph.Asteroid,
      BodyGlyph.Spacecraft,
    ];
    const words = packBodyGlyphs(glyphs);

    for (const [i, glyph] of glyphs.entries()) {
      expect(unpack(words, i)).toBe(glyph);
    }
  });

  it('keeps slots independent across the word boundary', () => {
    const glyphs = new Array<BodyGlyph>(20).fill(BodyGlyph.None);

    glyphs[7] = BodyGlyph.Asteroid;
    glyphs[8] = BodyGlyph.Spacecraft;
    glyphs[19] = BodyGlyph.Moon;

    const words = packBodyGlyphs(glyphs);

    expect(unpack(words, 6)).toBe(BodyGlyph.None);
    expect(unpack(words, 7)).toBe(BodyGlyph.Asteroid);
    expect(unpack(words, 8)).toBe(BodyGlyph.Spacecraft);
    expect(unpack(words, 9)).toBe(BodyGlyph.None);
    expect(unpack(words, 19)).toBe(BodyGlyph.Moon);
  });

  it('always returns exactly the uniform array length the shader declares', () => {
    expect(packBodyGlyphs([])).toHaveLength(BODY_GLYPH_WORDS);
    expect(packBodyGlyphs(new Array<BodyGlyph>(BODY_GLYPH_SLOTS * 2).fill(BodyGlyph.Moon))).toHaveLength(BODY_GLYPH_WORDS);
  });

  it('drops overflow instead of wrapping it onto another body', () => {
    const glyphs = new Array<BodyGlyph>(BODY_GLYPH_SLOTS + 4).fill(BodyGlyph.None);

    glyphs[BODY_GLYPH_SLOTS] = BodyGlyph.Ringed;

    const words = packBodyGlyphs(glyphs);

    expect(words.every((word) => word === 0)).toBe(true);
  });
});

describe('dot shaders', () => {
  const settings = new SettingsManager();

  it('draws a distinct shape for every glyph class', () => {
    const frag = createDotStyleGlsl(settings);
    // None is not drawn, and Terrestrial is the plain disc ktBodyGlyphAlpha falls back to.
    const dispatched = Object.values(BodyGlyph).filter((value): value is BodyGlyph => typeof value === 'number' && value !== BodyGlyph.None && value !== BodyGlyph.Terrestrial);

    /*
     * Every other class needs its own branch. Without this, adding a BodyGlyph member and
     * forgetting the shape leaves those bodies silently wearing the terrestrial disc - which
     * is exactly the "one icon for everything" problem the classes exist to fix.
     */
    for (const glyph of dispatched) {
      expect(frag).toContain(`glyph == ${glyph}`);
    }
    expect(frag).toContain('return ktTerrestrialAlpha(p, scale, aa);');
  });

  it('exports the same packed word and slot layout for plugins', () => {
    const lookup = createBodyGlyphLookupGlsl();

    expect(lookup).toContain('u_bodyGlyph[slot >> 3]');
    expect(lookup).toContain('(slot & 7) * 4');
  });
});
