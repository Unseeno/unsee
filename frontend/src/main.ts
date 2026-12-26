import { startAudience } from './audience.ts'
import { startCreatures } from './creature/troupe.ts'
import { startBlindTable } from './demos/blind-table.ts'
import { startChatDemo } from './demos/chat-demo.ts'
import { startMission } from './demos/mission-scene.ts'
import { startExplorer } from './explorer.ts'

const prefersStillness = matchMedia('(prefers-reduced-motion: reduce)').matches
const creatures = startCreatures(prefersStillness)
const lookout = creatures.get('lookout')
const dealer = creatures.get('dealer')

if (lookout) startMission(lookout, prefersStillness)
if (dealer) startBlindTable(dealer)
if (document.querySelector('.chat')) startChatDemo()
if (document.querySelector('.proof')) startExplorer()

const coins = document.querySelector<HTMLElement>('.coins')
if (coins) startAudience(coins, prefersStillness)
