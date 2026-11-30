/**
 * The builder's panel as the sidebar shows it: each built point as a compact row, «M на AB · AM : MB = 1 : 2»; the open
 * construction's editor and the one left unfinished, each by its catalog name and the element it changes.
 */
import { constructionSolidOf } from '@stereometry-3d/engine/construction';
import { describe, expect, it } from 'vitest';
import { addPoint, initialBuilder, startBuilder } from './planeBuilder.ts';
import { builderPanel, editsElement, initialTools } from './planeBuilderView.ts';

const CUBE = constructionSolidOf({ kind: 'cube' });
const OPTIONS = { picking: true, limit: undefined, direction: 0 } as const;
const withPoints = () => {
  const ratio = addPoint(startBuilder(initialBuilder(CUBE)), { edge: ['B', 'A'], mode: 'ratio', first: '1', second: '2' });
  return addPoint(ratio, { edge: ['C', 'C1'], mode: 'midpoint', first: '1', second: '1' });
};

describe('the sidebar’s rows and editors', () => {
  it('a point’s row: its segment as its ratio runs, then the ratio or the midpoint', () => {
    const panel = builderPanel(withPoints(), initialTools(), OPTIONS);
    expect(panel.points.map(({ name, summary }) => `${name} ${summary}`)).toEqual([
      'M на BA · BM : MA = 1 : 2',
      'N на CC₁ · середина',
    ]);
    // The full title stays for the buttons' names.
    expect(panel.points[0]?.title).toBe('M — BM : MA = 1 : 2');
  });

  it('the editor open, and the same construction left unfinished, by name and the element changed', () => {
    const state = withPoints();
    const id = state.points[0]?.id as string;
    const tools = initialTools();
    const adding = builderPanel(state, { ...tools, tool: 'point' }, OPTIONS);
    expect(adding.editor).toEqual({ tool: 'point', title: 'Точка на ребрі', editing: undefined, returnTo: undefined });
    expect(adding.draft).toBeUndefined();
    const left = { ...tools, parked: 'point' as const, pointDraft: { ...tools.pointDraft, editing: id } };
    const panel = builderPanel(state, left, OPTIONS);
    expect(panel.editor).toBeUndefined();
    expect(panel.draft).toEqual({ tool: 'point', title: 'Точка на ребрі', editing: 'M', returnTo: undefined });
    // A draft that changes an element is not taken up by the catalog's «add» button.
    expect(editsElement(left)).toBe(true);
    expect(editsElement({ ...tools, parked: 'point' })).toBe(false);
    expect(builderPanel(state, { ...tools, parked: 'diagonal' }, OPTIONS).draft?.title).toBe('Діагональ');
  });
});
