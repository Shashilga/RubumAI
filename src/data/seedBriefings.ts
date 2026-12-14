import type { BriefingTrack } from '../types';

export const SEED_BRIEFINGS: BriefingTrack[] = [
  {
    id: 'seed-transit-electrification',
    title: 'Sodium-Ion Batteries and Cold-Weather Transit Fleets',
    summary:
      'Field notes comparing sodium-ion packs against LFP cells across northern winter bus depots, focusing on charge acceptance below freezing and lifecycle cost.',
    sourceCategory: 'Research Notes',
    sourceWordCount: 540,
    format: 'digest',
    voice: 'Kore',
    createdAt: '2026-12-12T07:30:00.000Z',
    played: false,
    isDemo: true,
    chapters: [
      {
        id: 'seed-1-ch-1',
        title: 'Why Winter Ranges Drop',
        estimatedSeconds: 52,
        narrationText:
          'Municipal transit agencies in northern cities face a predictable winter bottleneck. When overnight depot temperatures drop below minus ten degrees Celsius, standard lithium iron phosphate battery packs demand heavy pre-heating before fast charging can begin. That thermal tax eats into depot turnaround windows and cuts usable route range by nearly a quarter.',
      },
      {
        id: 'seed-1-ch-2',
        title: 'Sodium-Ion Chemistry Advantage',
        estimatedSeconds: 48,
        narrationText:
          'Recent fleet trials in Harbin and Helsinki show that layered-oxide sodium-ion cells retain over eighty-five percent of their room-temperature discharge capacity at minus twenty degrees. Even better, they accept rapid charging without lithium plating risks, cutting morning pre-conditioning energy by more than half.',
      },
      {
        id: 'seed-1-ch-3',
        title: 'Depot Economics & Takeaway',
        estimatedSeconds: 42,
        narrationText:
          'While sodium-ion packs weigh roughly fifteen percent more per kilowatt-hour than top-tier LFP modules, city buses running fixed arterial loops rarely hit chassis weight limits. For agencies planning fleet renewals over the next three years, dual-chemistry depots offer the cleanest hedge against cold-weather service delays.',
      },
    ],
  },
  {
    id: 'seed-attention-residue',
    title: 'Attention Residue in Distributed Engineering Teams',
    summary:
      'Synthesis of three cognitive workload studies examining how asynchronous notifications fragment deep technical reasoning and how batching restores flow.',
    sourceCategory: 'Long-Form Article',
    sourceWordCount: 680,
    format: 'podcast',
    voice: 'Puck',
    createdAt: '2026-12-11T18:15:00.000Z',
    played: false,
    isDemo: true,
    chapters: [
      {
        id: 'seed-2-ch-1',
        title: 'The Cost of Rapid Context Switching',
        estimatedSeconds: 44,
        narrationText:
          'Alex: When an engineer glances at a chat thread mid-debug, the interruption looks like thirty seconds on the clock. Sam: Right, |yeah| but cognitive lab measurements tell a very different story. Even after returning to the editor, part of working memory remains anchored to the unresolved message.',
        dialogue: [
          {
            speaker: 'Alex',
            text: 'When an engineer glances at a chat thread mid-debug, the interruption looks like thirty seconds on the clock.',
          },
          {
            speaker: 'Sam',
            text: 'Right, |yeah| but cognitive lab measurements tell a very different story. Even after returning to the editor, part of working memory remains anchored to the unresolved message.',
          },
        ],
      },
      {
        id: 'seed-2-ch-2',
        title: 'Structured Quiet Windows',
        estimatedSeconds: 40,
        narrationText:
          'Alex: The teams that recovered the most deep work hours didn’t ban chat. They simply moved status updates into two predictable daily windows. Sam: |Mhm| And once expectations shifted from instant replies to same-window replies, pull request review turnaround actually improved.',
        dialogue: [
          {
            speaker: 'Alex',
            text: 'The teams that recovered the most deep work hours didn’t ban chat. They simply moved status updates into two predictable daily windows.',
          },
          {
            speaker: 'Sam',
            text: '|Mhm| And once expectations shifted from instant replies to same-window replies, pull request review turnaround actually improved.',
          },
        ],
      },
    ],
  },
  {
    id: 'seed-port-automation',
    title: 'Autonomous Yard Cranes & Maritime Turnaround Times',
    summary:
      'Briefing on how optical container tracking and predictive berth scheduling reduced vessel idle fuel burn at mid-sized regional ports.',
    sourceCategory: 'Industry Brief',
    sourceWordCount: 410,
    format: 'digest',
    voice: 'Charon',
    createdAt: '2026-12-10T16:40:00.000Z',
    played: true,
    isDemo: true,
    chapters: [
      {
        id: 'seed-3-ch-1',
        title: 'Synchronizing Berth and Rail Schedules',
        estimatedSeconds: 46,
        narrationText:
          'Historically, regional container terminals treated ship unloading and inland rail dispatch as separate queues. By pairing crane-mounted vision sensors with live rail slot telemetry, terminals can now stage outbound containers directly onto chassis without double-handling, shaving four hours off average vessel turnaround.',
      },
    ],
  },
];

export const SAMPLE_ARTICLE_TEMPLATES = [
  {
    label: 'Urban Grid & Microreactors',
    title: 'Data Center Power Constraints and Grid-Interactive Microgrids',
    text: `Data Center Power Constraints and Grid-Interactive Microgrids

Over the past eighteen months, utility interconnection queues for high-density compute campuses have stretched from two years to nearly five. Rather than waiting solely on new high-voltage transmission corridors, industrial operators are turning to co-located battery arrays paired with gas-turbine or fuel-cell microgrids that can shed non-urgent batch loads during regional peak heat waves.

Three structural shifts define this transition:
1. Flexible workload scheduling lets facilities drop 20 to 30 percent of power draw within ten minutes when grid operators issue a conservation signal, turning a rigid load into a dispatchable grid asset.
2. Long-duration iron-air and thermal brick storage systems are moving from pilot demos to commercial industrial parks, bridging multi-day wind lulls without diesel backup.
3. Standardized modular switchgear cuts on-site commissioning time by four months, making behind-the-meter upgrades viable for mid-market logistics hubs and municipal water plants alike.

For planners evaluating municipal energy resilience, the practical takeaway is straightforward: load flexibility is becoming just as valuable as raw generation capacity.`,
  },
  {
    label: 'Sleep & Memory Consolidation',
    title: 'Slow-Wave Oscillations and Motor Skill Retention',
    text: `Slow-Wave Oscillations and Motor Skill Retention

Neuroscience research over the past decade has overturned the idea that sleep is merely passive downtime. During deep non-REM slow-wave sleep, the hippocampus replays compressed sequences of daytime motor and spatial patterns at roughly ten times waking speed, transferring fragile short-term traces into durable neocortical networks.

Key findings from recent acoustic phase-locked stimulation trials include:
- Gently playing pink-noise pulses timed precisely to the up-state of slow brain waves boosts next-day recall accuracy by twelve to eighteen percent on sequence-learning tasks.
- Late-night caffeine or fragmented sleep disproportionately disrupts sleep spindles in the second half of the night, which impairs complex problem integration even when total sleep duration looks normal.
- Short twenty-minute afternoon naps rich in Stage 2 spindles can restore visual discrimination performance to morning baselines without inducing groggy sleep inertia.

The actionable insight for knowledge workers is that protecting consistent sleep timing matters more for creative synthesis than squeezing in an extra late-night hour of review.`,
  },
];
