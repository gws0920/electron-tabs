import { describe, expect, it } from 'vitest'
import { IdFactory, createIdFactory } from '../../src/core/ids'

describe('IdFactory', () => {
  it('should generate sequential ids with default prefixes when no prefix is given', () => {
    const ids = new IdFactory()
    expect(ids.nextTab()).toBe('t1')
    expect(ids.nextTab()).toBe('t2')
    expect(ids.nextPane()).toBe('p1')
    expect(ids.nextPane()).toBe('p2')
    expect(ids.nextSplit()).toBe('s1')
    expect(ids.nextSplit()).toBe('s2')
  })

  it('should use custom prefixes when a prefix is given', () => {
    const ids = new IdFactory({ tab: 'tab-', pane: 'pane-', split: 'split-' })
    expect(ids.nextTab()).toBe('tab-1')
    expect(ids.nextPane()).toBe('pane-1')
    expect(ids.nextSplit()).toBe('split-1')
  })

  it('should fall back to default prefixes when only part of the prefix is given', () => {
    const ids = new IdFactory({ pane: 'P' })
    expect(ids.nextTab()).toBe('t1')
    expect(ids.nextPane()).toBe('P1')
    expect(ids.nextSplit()).toBe('s1')
  })

  it('should keep counters independent when different kinds are generated', () => {
    const ids = new IdFactory()
    expect(ids.nextPane()).toBe('p1')
    expect(ids.nextTab()).toBe('t1')
    expect(ids.nextSplit()).toBe('s1')
    expect(ids.nextPane()).toBe('p2')
    expect(ids.nextTab()).toBe('t2')
  })

  it('should start from the given counters when initial counters are passed', () => {
    const ids = new IdFactory({}, { tab: 10, pane: 5 })
    expect(ids.nextTab()).toBe('t11')
    expect(ids.nextPane()).toBe('p6')
    expect(ids.nextSplit()).toBe('s1')
  })

  it('should skip reserved ids when reserve is called', () => {
    const ids = new IdFactory()
    ids.reserve('t5')
    expect(ids.nextTab()).toBe('t6')
  })

  it('should reserve every kind of id when reserve is called', () => {
    const ids = new IdFactory()
    ids.reserve('t3')
    ids.reserve('p4')
    ids.reserve('s7')
    expect(ids.nextTab()).toBe('t4')
    expect(ids.nextPane()).toBe('p5')
    expect(ids.nextSplit()).toBe('s8')
  })

  it('should ignore ids that do not match any prefix when reserving', () => {
    const ids = new IdFactory()
    ids.reserve('x9')
    ids.reserve('t')
    ids.reserve('tab1')
    ids.reserve('')
    expect(ids.nextTab()).toBe('t1')
    expect(ids.nextPane()).toBe('p1')
    expect(ids.nextSplit()).toBe('s1')
  })

  it('should never move a counter backwards when a smaller id is reserved', () => {
    const ids = new IdFactory()
    expect(ids.nextTab()).toBe('t1')
    expect(ids.nextTab()).toBe('t2')
    ids.reserve('t1')
    expect(ids.nextTab()).toBe('t3')
  })

  it('should reserve many ids at once when reserveAll is called', () => {
    const ids = new IdFactory()
    ids.reserveAll(['t2', 't9', 'p3', 's1', 'nope'])
    expect(ids.nextTab()).toBe('t10')
    expect(ids.nextPane()).toBe('p4')
    expect(ids.nextSplit()).toBe('s2')
  })

  it('should restart every counter when reset is called', () => {
    const ids = new IdFactory()
    ids.nextTab()
    ids.nextPane()
    ids.nextSplit()
    ids.reset()
    expect(ids.nextTab()).toBe('t1')
    expect(ids.nextPane()).toBe('p1')
    expect(ids.nextSplit()).toBe('s1')
  })

  it('should expose a copy of the counters when counters is called', () => {
    const ids = new IdFactory()
    ids.nextTab()
    const counters = ids.counters()
    expect(counters).toEqual({ tab: 1, pane: 0, split: 0 })
    counters.tab = 99
    expect(ids.counters()).toEqual({ tab: 1, pane: 0, split: 0 })
  })

  it('should return a working factory when createIdFactory is called', () => {
    const ids = createIdFactory({ tab: 'T' })
    expect(ids.nextTab()).toBe('T1')
  })
})
