import * as official from '@getpaseo/protocol/agent-labels'
import { expect, it } from 'vitest'
import { getOpenAgentTabLabel, getParentAddressFromLabels } from '@openatelier/backend-contract'

it.each([
  undefined, null, {}, { 'paseo.parent-agent-id': '  ' }, { 'paseo.parent-agent-id': 7 },
  { 'paseo.parent-agent-id': ' parent ' },
  { 'paseo.parent-agent-id': 'parent', 'paseo.parent-server-id': ' elsewhere ' },
  { 'paseo.parent-agent-id': 'parent', 'paseo.parent-server-id': '' },
])('reads the parent as Paseo does: %j', (labels) => {
  expect(getParentAddressFromLabels(labels, 'here')).toEqual(official.getParentAddressFromLabels(labels, 'here'))
})

it('names the label of a window as Paseo does', () => {
  expect(getOpenAgentTabLabel('window')).toBe(official.getOpenAgentTabLabel('window'))
})
