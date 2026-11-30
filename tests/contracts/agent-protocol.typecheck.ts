/**
 * Compile-only: the Toaster adapter, the Color picker adapter (shared by the palette's), the Onboarding adapter (shared by the checklist's) and the agent bridge declare the same
 * protocol on their own, because @cloudlet/toast and the registry components may not import
 * @cloudlet/agent. These checks fail the typecheck as soon as a copy drifts apart.
 */
import {
  createAgent, type ActResult, type Agent, type AgentChange, type AgentComponent, type AgentEntry, type AgentPermission, type AgentRunContext,
  type AgentRunOutcome, type AgentSignal, type AgentStepCall, type AgentStepCheck, type AgentStepNames, type AgentSummonOutcome,
  type AgentValue, type AgentVerbs,
} from '@cloudlet/agent';
import * as palette from '@/components/ui/color-palette/color-palette-agent';
import * as picker from '@/components/ui/color-picker/color-picker-agent';
import * as checklist from '@/components/ui/onboarding/checklist-agent';
import * as onboarding from '@/components/ui/onboarding/onboarding-agent';
import { createNotificationCenter } from '../../packages/toast/src/center.js';
import { createCloudlet } from '../../packages/toast/src/index.js';
import {
  toasterAgent, type AgentChangeShape, type AgentComponentShape, type AgentEntryShape, type AgentPermissionShape, type AgentRunContextShape,
  type AgentRunOutcomeShape, type AgentSignalShape, type AgentStepCallShape, type AgentStepCheckShape,
  type AgentStepNamesShape, type AgentSummonOutcomeShape, type AgentValueShape, type AgentVerbsShape, type CenterEntry, type CenterGroupEntry,
  type CenterNotificationEntry, type ToasterAgent, type ToasterCenterAgent, type ToasterCenterAgentEntry,
} from '../../packages/toast/src/agent.js';

/** True only when A and B are the same type, including readonly and optional modifiers. */
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const same = <A, B>(proof: Same<A, B>): void => { void proof; };

// Every protocol type, one by one: assignability alone would let a narrower copy slip through.
same<AgentEntry, AgentEntryShape>(true);
same<AgentSignal, AgentSignalShape>(true);
same<AgentValue, AgentValueShape>(true);
same<AgentPermission, AgentPermissionShape>(true);
same<AgentStepCall, AgentStepCallShape>(true);
same<AgentStepNames, AgentStepNamesShape>(true);
same<AgentStepCheck, AgentStepCheckShape>(true);
same<AgentRunContext, AgentRunContextShape>(true);
same<AgentRunOutcome, AgentRunOutcomeShape>(true);
same<AgentSummonOutcome, AgentSummonOutcomeShape>(true);
same<AgentChange, AgentChangeShape>(true);
same<AgentVerbs, AgentVerbsShape>(true);
same<AgentComponent, AgentComponentShape>(true);

// The Color picker's copy, which the palette's adapter shares.
same<AgentEntry, picker.AgentEntryShape>(true);
same<AgentSignal, picker.AgentSignalShape>(true);
same<AgentValue, picker.AgentValueShape>(true);
same<AgentPermission, picker.AgentPermissionShape>(true);
same<AgentStepCall, picker.AgentStepCallShape>(true);
same<AgentStepNames, picker.AgentStepNamesShape>(true);
same<AgentStepCheck, picker.AgentStepCheckShape>(true);
same<AgentRunContext, picker.AgentRunContextShape>(true);
same<AgentRunOutcome, picker.AgentRunOutcomeShape>(true);
same<AgentSummonOutcome, picker.AgentSummonOutcomeShape>(true);
same<AgentChange, picker.AgentChangeShape>(true);
same<AgentVerbs, picker.AgentVerbsShape>(true);
same<AgentComponent, picker.AgentComponentShape>(true);
same<Agent['connect'], picker.AgentConnectorShape['connect']>(true);

// The Onboarding tour's own copy: installing the tour does not install the picker.
same<AgentEntry, onboarding.AgentEntryShape>(true);
same<AgentSignal, onboarding.AgentSignalShape>(true);
same<AgentValue, onboarding.AgentValueShape>(true);
same<AgentPermission, onboarding.AgentPermissionShape>(true);
same<AgentStepCall, onboarding.AgentStepCallShape>(true);
same<AgentStepNames, onboarding.AgentStepNamesShape>(true);
same<AgentStepCheck, onboarding.AgentStepCheckShape>(true);
same<AgentRunContext, onboarding.AgentRunContextShape>(true);
same<AgentRunOutcome, onboarding.AgentRunOutcomeShape>(true);
same<AgentSummonOutcome, onboarding.AgentSummonOutcomeShape>(true);
same<AgentChange, onboarding.AgentChangeShape>(true);
same<AgentVerbs, onboarding.AgentVerbsShape>(true);
same<AgentComponent, onboarding.AgentComponentShape>(true);
same<Agent['connect'], onboarding.AgentConnectorShape['connect']>(true);

export function verifyAgentProtocol(bridgeComponent: AgentComponent, bridgeEntry: AgentEntry, toasterEntry: AgentEntryShape) {
  const agent = createAgent();
  // The adapter's result is what connect takes, with no cast.
  const disconnect: () => void = agent.connect(toasterAgent(createCloudlet()));
  const adapter: ToasterAgent = toasterAgent(createCloudlet(), { name: 'secondary' });
  const forward: AgentComponent = adapter;
  // The bridge's component and record fit the adapter's copies of them.
  const backward: AgentComponentShape = bridgeComponent;
  const entry: AgentEntryShape = bridgeEntry;
  const entryBack: AgentEntry = toasterEntry;
  void [disconnect, forward, backward, entry, entryBack];
}

export function verifyCenterAgent(record: ToasterCenterAgentEntry, center: CenterEntry, group: CenterGroupEntry, notification: CenterNotificationEntry) {
  const agent = createAgent();
  const controller = createCloudlet();
  const adapter: ToasterCenterAgent = toasterAgent(controller, { center: createNotificationCenter(controller) });
  // With a center the adapter is still what connect takes, and each of its records is a bridge record.
  const disconnect: () => void = agent.connect(adapter);
  const forward: AgentComponent = adapter;
  const entries: readonly AgentEntry[] = adapter.snapshot();
  const records: readonly AgentEntry[] = [record, center, group, notification];
  // A toast's record carries its place in the center, and every field reaches the agent as a value.
  const place: AgentValue | undefined = record.component === 'notification' ? record.center : undefined;
  // @ts-expect-error With a center the records are not the Toaster's alone.
  const narrowed: ToasterAgent = adapter;
  // Without a center the adapter is the one of 1.4.
  const plain: ToasterAgent = toasterAgent(controller);
  void [disconnect, forward, entries, records, place, narrowed, plain];
}

export function verifyPickerAgent(bridgeEntry: AgentEntry, pickerRecord: picker.ColorPickerEntry) {
  // An agent is what the hook takes, with no cast, and the picker's record is a bridge record.
  const connector: picker.AgentConnectorShape = createAgent();
  const pickerEntry: AgentEntry = pickerRecord;
  // @ts-expect-error A bridge record is not necessarily the picker's.
  const narrowed: picker.ColorPickerEntry = bridgeEntry;
  void [connector, pickerEntry, narrowed];
}

export function verifyPaletteAgent(bridgeEntry: AgentEntry, paletteRecord: palette.ColorPaletteEntry) {
  // The palette's record is a bridge record; its hook takes what the picker's does.
  const connector: Parameters<typeof palette.useColorPaletteAgent>[0] = createAgent();
  const paletteEntry: AgentEntry = paletteRecord;
  // @ts-expect-error A bridge record is not necessarily the palette's.
  const narrowed: palette.ColorPaletteEntry = bridgeEntry;
  void [connector, paletteEntry, narrowed];
}

export function verifyOnboardingAgent(bridgeEntry: AgentEntry, onboardingRecord: onboarding.OnboardingEntry) {
  // An agent is what the hook takes, with no cast, and the tour's record is a bridge record.
  const connector: onboarding.AgentConnectorShape = createAgent();
  const onboardingEntry: AgentEntry = onboardingRecord;
  // @ts-expect-error A bridge record is not necessarily the tour's.
  const narrowed: onboarding.OnboardingEntry = bridgeEntry;
  const verbs: AgentVerbs = onboarding.ONBOARDING_VERBS;
  // The reminders reach the agent as a plain value, as every field of a record does.
  const remind: AgentValue = onboardingRecord.remind;
  const waiting: AgentValue = onboardingRecord.waiting;
  void [connector, onboardingEntry, narrowed, verbs, remind, waiting];
}

export function verifyChecklistAgent(bridgeEntry: AgentEntry, checklistRecord: checklist.OnboardingChecklistEntry) {
  // The checklist's hook takes what the tour's does, and its record is a bridge record.
  const connector: Parameters<typeof checklist.useOnboardingChecklistAgent>[0] = createAgent();
  const checklistEntry: AgentEntry = checklistRecord;
  // @ts-expect-error A bridge record is not necessarily the checklist's.
  const narrowed: checklist.OnboardingChecklistEntry = bridgeEntry;
  const verbs: AgentVerbs = checklist.ONBOARDING_CHECKLIST_VERBS;
  const tasks: AgentValue = checklistRecord.tasks;
  void [connector, checklistEntry, narrowed, verbs, tasks];
}

export async function verifyAct(): Promise<string | undefined> {
  // The platform's AbortSignal is what act takes.
  const controller = new AbortController();
  const agent = createAgent({
    timeout: 1_000,
    allow: async (step, { signal }) => !step.needsPerson && !signal.aborted,
  });
  const result: ActResult = await agent.act({ steps: [{ ref: 'toaster', action: 'clear' }] }, { signal: controller.signal });
  // @ts-expect-error A step names its record by ref.
  void agent.act({ steps: [{ action: 'clear' }] });
  return result.ok ? result.steps[0]?.ref : result.error.message;
}
