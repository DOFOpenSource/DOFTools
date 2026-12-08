import { describe, expect, it } from 'vitest'
import { builtinTools } from '../tools/builtins'
import { ToolRegistry } from '../tools/registry'
import { vocalProjectToolId } from '../tools/vocal-project-formats'
import { filterTools } from './tool-filter'

describe('multi-tag tool discovery', () => {
  it('requires all selected tags, regardless of selection order', () => {
    expect(filterTools(builtinTools, '', ['video', 'parse']).map((tool) => tool.id)).toEqual([
      'social-link',
    ])
    expect(filterTools(builtinTools, '', ['parse', 'video']).map((tool) => tool.id)).toEqual([
      'social-link',
    ])
    expect(filterTools(builtinTools, '', ['audio', 'parse'])).toEqual([])
    expect(filterTools(builtinTools, '', ['parse']).map((tool) => tool.id)).toEqual([
      'share-link',
      'social-link',
    ])
    expect(filterTools(builtinTools, '', [])).toEqual(builtinTools)
    expect(filterTools(builtinTools, '', ['online']).map((tool) => tool.id)).toEqual([
      'share-link',
      'social-link',
    ])
    expect(
      filterTools(builtinTools, '', ['online', 'video', 'parse']).map((tool) => tool.id),
    ).toEqual(['social-link'])
  })
  it('shows the untagged vocal project converter under Other only', () => {
    const registry = new ToolRegistry()
    for (const tool of builtinTools) registry.register(tool)
    const tool = registry.get(vocalProjectToolId)
    const tools = registry.list()
    expect(tool?.tags).toEqual(['other'])
    expect(filterTools(tools, '', ['other'])).toContain(tool)
    expect(filterTools(tools, '', ['audio'])).not.toContain(tool)
    expect(filterTools(tools, '', ['document'])).not.toContain(tool)
  })
  it('combines the intersection with bilingual task search and conversion direction', () => {
    expect(filterTools(builtinTools, '哔哩哔哩', ['parse'])[0].id).toBe('social-link')
    for (const query of ['视频号', '小红书', 'WeChat Channels', 'Xiaohongshu', 'Instagram', '画质'])
      expect(filterTools(builtinTools, query, ['video', 'parse'])[0].id).toBe('social-link')
    expect(filterTools(builtinTools, 'X', [])[0].id).toBe('social-link')
    expect(filterTools(builtinTools, 'X', ['parse'])[0].id).toBe('social-link')
    expect(filterTools(builtinTools, 'cloud drive', ['video', 'parse'])).toEqual([])
    for (const query of ['视频转GIF', 'video to gif'])
      expect(filterTools(builtinTools, query, [])[0].id).toBe('video-gif')
    for (const query of ['GIF转视频', 'gif to video'])
      expect(filterTools(builtinTools, query, [])[0].id).toBe('gif-video')
    expect(filterTools(builtinTools, 'png to jpgg', [])[0].id).toBe('image-convert')
    for (const query of ['视频替换音频', 'replace video audio', '配音'])
      expect(filterTools(builtinTools, query, ['video', 'audio'])[0].id).toBe('video-audio-replace')
  })
})
