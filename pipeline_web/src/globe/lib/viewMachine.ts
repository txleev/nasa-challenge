export type ViewState =
  | { phase: 'orbit' }
  | { phase: 'descending' | 'surface' | 'ascending'; id: string }

export type ViewAction = { type: 'select'; id: string } | { type: 'back' } | { type: 'flightDone' }

export const INITIAL_VIEW: ViewState = { phase: 'orbit' }

/** Actions that make no sense in the current phase return the same state object. */
export function viewReducer(state: ViewState, action: ViewAction): ViewState {
  switch (state.phase) {
    case 'orbit':
      return action.type === 'select' ? { phase: 'descending', id: action.id } : state
    case 'descending':
      if (action.type === 'flightDone') return { phase: 'surface', id: state.id }
      if (action.type === 'back') return { phase: 'ascending', id: state.id }
      return state
    case 'surface':
      return action.type === 'back' ? { phase: 'ascending', id: state.id } : state
    case 'ascending':
      if (action.type === 'flightDone') return INITIAL_VIEW
      if (action.type === 'select') return { phase: 'descending', id: action.id }
      return state
  }
}
