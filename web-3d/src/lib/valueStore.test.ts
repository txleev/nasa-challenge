import { createValueStore } from './valueStore'

it('holds a value and tells subscribers when it changes', () => {
  const store = createValueStore<number | null>(null)
  const seen: (number | null)[] = []
  const unsubscribe = store.subscribe(() => seen.push(store.get()))
  store.set(3)
  store.set(3) // same value: nobody is woken
  store.set(null)
  unsubscribe()
  store.set(7)
  expect(seen).toEqual([3, null])
  expect(store.get()).toBe(7)
})
