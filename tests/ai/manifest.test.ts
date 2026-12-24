/**
 * ai/manifest · 机器可读描述的契约测试
 *
 * 关键点：manifest 必须与 `src/types.ts` 的 `TabsCommand` / `TabsEventMap` **逐项对齐**。
 * 这里直接从 `src/types.ts` 源码解析出联合类型与事件表作为「真值」，
 * 因此即使只跑 vitest（不做类型检查），契约漂移也会被立刻发现。
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMMAND_TYPES, EVENT_TYPES, getManifest } from '../../src/ai/manifest'
import type { TabsCommand, TabsEventType } from '../../src/types'

/* ------------------------------------------------------------------ */
/* 从 src/types.ts 解析真值                                            */
/* ------------------------------------------------------------------ */

const TYPES_SRC = readFileSync(resolve(process.cwd(), 'src/types.ts'), 'utf8')

interface UnionField {
  name: string
  optional: boolean
  raw: string
}

interface UnionMember {
  type: string
  fields: UnionField[]
}

function parseCommandUnion(): UnionMember[] {
  const start = TYPES_SRC.indexOf('export type TabsCommand =')
  expect(start).toBeGreaterThan(-1)
  const end = TYPES_SRC.indexOf('export interface TabsCommandResult', start)
  expect(end).toBeGreaterThan(start)
  const block = TYPES_SRC.slice(start, end)

  const members: UnionMember[] = []
  for (const line of block.split('\n')) {
    const member = /^\s*\|\s*\{(.*)\}\s*$/.exec(line)
    if (!member) continue
    const fields = member[1]
      .split(';')
      .map(part => part.trim())
      .filter(part => part.length > 0)
      .map<UnionField>(raw => {
        const field = /^([A-Za-z_$][\w$]*)(\?)?:\s*(.+)$/.exec(raw)
        if (!field) throw new Error(`无法解析 TabsCommand 字段：${raw}`)
        return { name: field[1], optional: field[2] === '?', raw: field[3].trim() }
      })
    const typeField = fields.find(f => f.name === 'type')
    if (!typeField) throw new Error(`TabsCommand 成员缺少 type：${line}`)
    const literal = /^'(.+)'$/.exec(typeField.raw)
    if (!literal) throw new Error(`TabsCommand 的 type 必须是字面量：${line}`)
    members.push({ type: literal[1], fields })
  }
  expect(members.length).toBeGreaterThan(0)
  return members
}

function parseEventTypes(): string[] {
  const start = TYPES_SRC.indexOf('export interface TabsEventMap')
  expect(start).toBeGreaterThan(-1)
  const end = TYPES_SRC.indexOf('export type TabsEventType', start)
  expect(end).toBeGreaterThan(start)
  const block = TYPES_SRC.slice(start, end)

  const out: string[] = []
  for (const line of block.split('\n')) {
    const hit = /^\s*(?:'([\w-]+)'|([A-Za-z_$][\w$]*))\s*:\s*\{/.exec(line)
    if (hit) out.push(hit[1] ?? hit[2])
  }
  expect(out.length).toBeGreaterThan(0)
  return out
}

const UNION = parseCommandUnion()
const UNION_TYPES = UNION.map(m => m.type)
const EVENT_TYPES_IN_TYPES = parseEventTypes()

/** 契约里没写、但运行时语义上必须提供的字段（manifest 的 required 允许额外包含它们） */
const SEMANTICALLY_REQUIRED: Record<string, string[]> = { split: ['tabId'] }

/* ------------------------------------------------------------------ */
/* 编译期对齐（tsc 报错即漂移）                                        */
/* ------------------------------------------------------------------ */

type Extends<A, B> = [A] extends [B] ? true : false
type Same<A, B> = Extends<A, B> extends true ? (Extends<B, A> extends true ? true : never) : never

const COMMANDS_IN_SYNC: Same<TabsCommand['type'], (typeof COMMAND_TYPES)[number]> = true
const EVENTS_IN_SYNC: Same<TabsEventType, (typeof EVENT_TYPES)[number]> = true

/* ------------------------------------------------------------------ */

describe('ai/manifest · 与 src/types.ts 对齐', () => {
  it('should cover exactly the TabsCommand union when the command list is compared with src/types.ts', () => {
    expect(COMMANDS_IN_SYNC).toBe(true)
    expect([...COMMAND_TYPES].sort()).toEqual([...UNION_TYPES].sort())
    expect(getManifest().commands.map(c => c.type).sort()).toEqual([...UNION_TYPES].sort())
  })

  it('should declare exactly the union fields in parameters.properties when a command is described', () => {
    for (const member of UNION) {
      const command = getManifest().commands.find(c => c.type === member.type)
      expect(command, `manifest 缺少命令 ${member.type}`).toBeDefined()
      const properties = command!.parameters.properties as Record<string, unknown>
      expect(Object.keys(properties).sort(), `命令 ${member.type} 的字段集合不一致`).toEqual(
        member.fields.map(f => f.name).sort(),
      )
    }
  })

  it('should mark every required union field in parameters.required when a command has required fields', () => {
    for (const member of UNION) {
      const command = getManifest().commands.find(c => c.type === member.type)!
      const required = command.parameters.required as string[]
      const mustHave = member.fields.filter(f => !f.optional).map(f => f.name)
      for (const name of mustHave) {
        expect(required, `命令 ${member.type} 的 required 缺少 ${name}`).toContain(name)
      }
    }
  })

  it('should only require declared fields when parameters.required is inspected', () => {
    for (const member of UNION) {
      const command = getManifest().commands.find(c => c.type === member.type)!
      const required = command.parameters.required as string[]
      const properties = command.parameters.properties as Record<string, unknown>
      const declared = member.fields.map(f => f.name)
      const allowed = new Set([...declared, ...(SEMANTICALLY_REQUIRED[member.type] ?? [])])
      for (const name of required) {
        expect(Object.prototype.hasOwnProperty.call(properties, name), `${member.type}.${name} 未声明`).toBe(true)
        expect(allowed.has(name), `命令 ${member.type} 不应要求 ${name}`).toBe(true)
      }
      // 语义必填项必须真的出现在 required 里
      for (const name of SEMANTICALLY_REQUIRED[member.type] ?? []) {
        expect(required, `命令 ${member.type} 应把 ${name} 标为必填`).toContain(name)
      }
    }
  })

  it('should pin the command name with a const type field when a command is described', () => {
    for (const command of getManifest().commands) {
      const properties = command.parameters.properties as Record<string, Record<string, unknown>>
      expect(properties.type, `命令 ${command.type} 缺少 type 字段描述`).toBeDefined()
      expect(properties.type.const).toBe(command.type)
      expect(properties.type.enum).toEqual([command.type])
      expect((command.parameters.required as string[])).toContain('type')
    }
  })

  it('should cover exactly the TabsEventMap keys when the event list is compared with src/types.ts', () => {
    expect(EVENTS_IN_SYNC).toBe(true)
    expect([...EVENT_TYPES].sort()).toEqual([...EVENT_TYPES_IN_TYPES].sort())
    expect(getManifest().events.map(e => e.type).sort()).toEqual([...EVENT_TYPES_IN_TYPES].sort())
  })
})

describe('ai/manifest · 结构', () => {
  it('should return pure JSON data when getManifest is called', () => {
    const manifest = getManifest()
    expect(() => JSON.stringify(manifest)).not.toThrow()
    expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest)
  })

  it('should return an independent copy when getManifest is called twice', () => {
    const a = getManifest()
    const b = getManifest()
    expect(a).not.toBe(b)
    expect(a.commands).not.toBe(b.commands)
    ;(a.commands[0].parameters.properties as Record<string, unknown>).hacked = true
    a.commands.pop()
    expect(getManifest().commands.length).toBe(UNION_TYPES.length)
    expect(
      (getManifest().commands[0].parameters.properties as Record<string, unknown>).hacked,
    ).toBeUndefined()
  })

  it('should describe name, version and description when the manifest is inspected', () => {
    const manifest = getManifest()
    expect(manifest.name).toBe('electron-tabs')
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(manifest.description.length).toBeGreaterThan(0)
  })

  it('should give every command a non-empty description when the manifest is inspected', () => {
    for (const command of getManifest().commands) {
      expect(typeof command.description).toBe('string')
      expect(command.description.trim().length, `命令 ${command.type} 缺少描述`).toBeGreaterThan(0)
    }
  })

  it('should use a draft-07 compatible object schema when parameters are inspected', () => {
    for (const command of getManifest().commands) {
      const params = command.parameters
      expect(params.type, `${command.type} 的 parameters 不是 object`).toBe('object')
      expect(Array.isArray(params.required)).toBe(true)
      expect(params.additionalProperties, `${command.type} 应禁止未知字段`).toBe(false)
      const properties = params.properties as Record<string, Record<string, unknown>>
      for (const [name, schema] of Object.entries(properties)) {
        expect(typeof schema.description, `${command.type}.${name} 缺少描述`).toBe('string')
        expect(schema.type !== undefined, `${command.type}.${name} 缺少 type`).toBe(true)
        const types = Array.isArray(schema.type) ? schema.type : [schema.type]
        for (const type of types) {
          expect(
            ['string', 'boolean', 'number', 'integer', 'object', 'array', 'null'],
            `${command.type}.${name} 的 type 非法：${String(type)}`,
          ).toContain(type)
        }
      }
    }
  })

  it('should constrain enum fields when edge, layout, badge type and tone are described', () => {
    const byType = new Map(getManifest().commands.map(c => [c.type, c]))
    const props = (type: TabsCommand['type']): Record<string, Record<string, unknown>> =>
      byType.get(type)!.parameters.properties as Record<string, Record<string, unknown>>

    expect(props('split').edge.enum).toEqual(['left', 'right', 'top', 'bottom'])
    expect(props('set-layout').layout.enum).toEqual(['top', 'side'])
    expect(props('set-progress').progress.type).toEqual(['number', 'null'])
    expect(props('set-progress').progress.minimum).toBe(0)
    expect(props('set-progress').progress.maximum).toBe(1)
    expect(props('resize').ratio.minimum).toBe(0.05)
    expect(props('resize').ratio.maximum).toBe(0.95)

    const badge = props('set-badge').badge
    expect(badge.type).toEqual(['object', 'null'])
    const badgeProps = badge.properties as Record<string, Record<string, unknown>>
    expect(badgeProps.type.enum).toEqual(['dot', 'count'])
    expect(badgeProps.tone.enum).toEqual(['danger', 'accent', 'warning', 'success'])
    expect(badge.required).toEqual(['type'])
  })

  it('should describe every event payload when the manifest is inspected', () => {
    for (const event of getManifest().events) {
      expect(event.description.trim().length, `事件 ${event.type} 缺少描述`).toBeGreaterThan(0)
      expect(event.payload.trim().length, `事件 ${event.type} 缺少 payload 说明`).toBeGreaterThan(0)
    }
  })

  it('should describe the snapshot structure when state.schema is inspected', () => {
    const { state } = getManifest()
    expect(state.description.trim().length).toBeGreaterThan(0)
    expect(state.schema.type).toBe('object')
    const properties = state.schema.properties as Record<string, Record<string, unknown>>
    expect(Object.keys(properties).sort()).toEqual(
      ['activePaneId', 'layout', 'order', 'rev', 'root', 'tabs'].sort(),
    )
    expect(state.schema.required).toEqual(['rev', 'layout', 'tabs', 'root', 'activePaneId', 'order'])
    expect(properties.rev.type).toBe('number')
    expect(properties.layout.enum).toEqual(['top', 'side'])
    expect(properties.order.type).toBe('array')
    expect(JSON.parse(JSON.stringify(state.schema))).toEqual(state.schema)
  })
})
