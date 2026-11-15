import { INITIAL_VIEW, viewReducer, type ViewAction, type ViewState } from './viewMachine'

const d = (id = 'jezero'): ViewState => ({ phase: 'descending', id })
const s = (id = 'jezero'): ViewState => ({ phase: 'surface', id })
const a = (id = 'jezero'): ViewState => ({ phase: 'ascending', id })

it.each<[string, ViewState, ViewAction, ViewState]>([
  ['orbit + select starts a descent', INITIAL_VIEW, { type: 'select', id: 'jezero' }, d()],
  ['descent ends on the surface', d(), { type: 'flightDone' }, s()],
  ['back from the surface ascends', s(), { type: 'back' }, a()],
  ['ascent ends in orbit', a(), { type: 'flightDone' }, INITIAL_VIEW],
  ['back mid-descent reverses', d(), { type: 'back' }, a()],
  ['select mid-ascent retargets', a(), { type: 'select', id: 'gale' }, d('gale')],
])('%s', (_name, state, action, expected) => {
  expect(viewReducer(state, action)).toEqual(expected)
})

it('ignores actions that make no sense in a phase by returning the same object', () => {
  const mid = d()
  expect(viewReducer(mid, { type: 'select', id: 'gale' })).toBe(mid)
  expect(viewReducer(INITIAL_VIEW, { type: 'back' })).toBe(INITIAL_VIEW)
  expect(viewReducer(INITIAL_VIEW, { type: 'flightDone' })).toBe(INITIAL_VIEW)
  const surface = s()
  expect(viewReducer(surface, { type: 'select', id: 'gale' })).toBe(surface)
  expect(viewReducer(surface, { type: 'flightDone' })).toBe(surface)
  const up = a()
  expect(viewReducer(up, { type: 'back' })).toBe(up)
})

it('never yields an invalid state for any state x action', () => {
  const states = [INITIAL_VIEW, d(), s(), a()]
  const actions: ViewAction[] = [{ type: 'select', id: 'gale' }, { type: 'back' }, { type: 'flightDone' }]
  for (const state of states) {
    for (const action of actions) {
      const next = viewReducer(state, action)
      expect(['orbit', 'descending', 'surface', 'ascending']).toContain(next.phase)
      expect('id' in next).toBe(next.phase !== 'orbit')
    }
  }
})
