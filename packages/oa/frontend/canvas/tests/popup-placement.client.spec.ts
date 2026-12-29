import { describe, expect, it } from 'vitest'
import { placePopup, type PopupAnchor } from '../src/layout/popup-placement.ts'

const area = { width: 1440, height: 900 }
const panel = { width: 392, height: 320 }
const linkPanelOptions = { prefer: 'end', gap: 9 } as const
const tabPanelOptions = { prefer: 'start', gap: 9 } as const

function buttonAt(left: number, top: number): PopupAnchor {
  return { left, top, right: left + 24, bottom: top + 24 }
}

describe('placing a popup by its anchor (卡片实现规格 18)', () => {
  it('opens below a button near the top left, growing rightwards when leftwards does not fit', () => {
    const placed = placePopup(buttonAt(100, 60), panel, area, linkPanelOptions)
    expect(placed.vertical).toBe('below')
    expect(placed.top).toBe(60 + 24 + 9)
    expect(placed.horizontal).toBe('start')
    expect(placed.left).toBe(100)
    expect(placed.maxHeight).toBe(900 - 84 - 9 - 8)
  })

  it('opens below a button near the top right on its preferred side, right edges lined up', () => {
    const placed = placePopup(buttonAt(1200, 60), panel, area, linkPanelOptions)
    expect(placed.horizontal).toBe('end')
    expect(placed.left + placed.width).toBe(1224)
  })

  it('turns above a button near the bottom, its bottom edge one gap above the anchor', () => {
    const placed = placePopup(buttonAt(100, 800), panel, area, tabPanelOptions)
    expect(placed.vertical).toBe('above')
    expect(placed.top + 320).toBe(800 - 9)
    expect(placed.maxHeight).toBe(800 - 9 - 8)
  })

  it('turns above at the bottom right too', () => {
    const placed = placePopup(buttonAt(1300, 800), panel, area, linkPanelOptions)
    expect(placed.vertical).toBe('above')
    expect(placed.horizontal).toBe('end')
    expect(placed.left + placed.width).toBe(1324)
  })

  it('goes to the roomier side and caps its height when it fits on neither', () => {
    const tall = { width: 392, height: 700 }
    const placed = placePopup(buttonAt(500, 500), tall, area, linkPanelOptions)
    expect(placed.vertical).toBe('above')
    expect(placed.maxHeight).toBe(500 - 9 - 8)
    expect(placed.top).toBe(8)
  })

  it('is held inside the area when it fits on neither side, and narrows to a narrow window', () => {
    const narrowArea = { width: 300, height: 900 }
    const placed = placePopup(buttonAt(140, 60), panel, narrowArea, linkPanelOptions)
    expect(placed.width).toBe(300 - 16)
    expect(placed.horizontal).toBe('clamped')
    expect(placed.left).toBe(8)
  })

  it('clamps when neither side fits in a wide enough area', () => {
    const placed = placePopup({ left: 1000, top: 60, right: 1000, bottom: 60 }, { width: 1100, height: 100 }, area, tabPanelOptions)
    expect(placed.horizontal).toBe('clamped')
    expect(placed.left).toBe(1440 - 8 - 1100)
  })

  it('keeps the beak under the anchor, at least 16 from either edge', () => {
    const tab: PopupAnchor = { left: 300, top: 60, right: 420, bottom: 88 }
    const underTab = placePopup(tab, panel, area, tabPanelOptions)
    expect(underTab.left + underTab.beakX).toBe(360)
    const underButton = placePopup(buttonAt(1200, 60), panel, area, linkPanelOptions)
    expect(underButton.beakX).toBe(underButton.width - 16)
  })
})
