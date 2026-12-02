'use client';

import { useOnboardingAgent, type AgentConnectorShape, type OnboardingAgentOptions } from '../onboarding/onboarding-agent';
import { ISLAND_LABELS, type OnboardingIslandLabels, type OnboardingIslandProps } from './onboarding-island';

// The Island tour's side of the agent bridge. It is the Onboarding tour's adapter as it is: the
// same record, verbs and permissions, read from the same step engine, so an agent drives the tour
// the same way whichever presentation shows it. What differs is who else reads the Island: the
// Toaster's adapter of the same controller reports the Island as taken by a guest and refuses to
// open notifications meanwhile, naming the guest. The guest is named after the tour's record, so the
// agent reads that one record for the step and steers the tour through it.

/**
 * Connects an `OnboardingIsland` tour to the agent bridge through its props:
 *
 * ```tsx
 * const tour = useOnboardingIslandAgent(agent, { steps, defaultOpen: true, storageKey: 'tour' });
 * <OnboardingIsland {...tour} />
 * ```
 *
 * The tour appears in `agent.snapshot()` as the Onboarding tour's record (`OnboardingEntry`) and
 * takes the same steps, `start [id?]`, `next`, `back`, `go [id]` and `close`, with the same rules:
 * see `useOnboardingAgent`. Its `label` is `labels.tour` ("Product tour") unless `options.label`
 * names it otherwise. Only this record describes the step: with `toasterAgent` of the same
 * controller on the agent, the Toaster's record says just that the Island is taken, `guest: { ref }`
 * with this record's `ref`, and its `open` and `show` answer "A tour is in progress in the Island"
 * until the tour ends. To name the guest by the record, the hook gives the Island the record's `ref`
 * as its name, so screen readers name the Island by it as well while an agent is connected. With
 * `agent` null or undefined the props come back as they are.
 *
 * @experimental The protocol may change before the bridge reaches 1.0.
 */
export function useOnboardingIslandAgent<Props extends OnboardingIslandProps>(
  agent: AgentConnectorShape | null | undefined,
  props: Props,
  options: OnboardingAgentOptions = {},
): Props {
  const name = options.name ?? DEFAULT_NAME;
  const label = options.label ?? props.labels?.tour ?? ISLAND_LABELS.tour;
  const tour = useOnboardingAgent(agent, props, { name, label });
  if (!agent) return props;
  return { ...tour, labels: namedForAgent(props.labels, name) };
}

/**
 * The words the Island tour gets while an agent is connected: the guest takes the record's `ref` as
 * its name, so the Toaster's record points at this record (`guest.ref`). The guide has one name for
 * the guest, which also names the Island's landmark for screen readers; the only place that decides
 * it is here.
 */
function namedForAgent(labels: OnboardingIslandProps['labels'], ref: string): Partial<OnboardingIslandLabels> {
  return { ...labels, tour: ref };
}

const DEFAULT_NAME = 'onboarding';
