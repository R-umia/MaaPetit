# Crop Planning Data and Open Questions

This reference covers a single crop planning calculation. The modules live under `client/src/utils/`. For the existing catalog and Radiant tools, see [Workbenches](../manual/features/workbenches.md).

## Reused data

| Source | What the planner reads | Scope |
| --- | --- | --- |
| `CROP_CATALOG` in `cropPlantingData.ts` | 17 crops, 153 fruits, 68 Radiant variants, single-day flag, harvest count and prices | Join crops by `seedId` and specific variants by `fruitId`. Prices do not affect King probability |
| `client/src/data/handbook/cropDetails.json` | Fruit IDs for stunted, normal, Strange, Plump and Dreamcrown forms | Use `odd` for Strange and `bountiful` for Plump. The per-harvest fruit cap `maxFruits` cannot establish how many plants can be transplanted |
| `RADIANT_PITY_TABLE`, `mutants` and `cropRadiant.ts` | Ordinary King streak, base weights, induction colors, thresholds and bonuses | These apply after King formation. The Radiant tool and planner use the same function |
| `PLANTING_LEVELS` and `useCropProgress` | Workbench levels 1–12 and ordinary King streaks 0–4 | Current values can be passed in. A collection mark only shows that the item was obtained at least once |
| `petitServerDayKey` and `shiftDay` | The game date at the selected server's 06:00 reset, plus whole calendar days | A one-day crop matures at the next 06:00. Sowing at 05:59 and at 06:00 falls on different game days |

## Added planning data

### First harvest and regrowth

`cropPlannerData.ts` separates time to first harvest from harvest count. It uses the existing single-day flag and a checked list of two-day crops, including melon and corn. Check new crops individually before assigning a duration. The growth stage count `stages` alone cannot establish it.

| Crops | Resets to first harvest | Maximum harvests | Later harvest intervals |
| --- | --- | --- | --- |
| Wheat, rice, chili, garlic, dragon fruit | 1 | 1 | None |
| Tomato, passion fruit, melon, potato, pineapple, cabbage, corn, strawberry, cucumber, carrot, eggplant, blueberry | 2 | 3 | Unknown |

Count from sowing for the first harvest and from the **actual previous picking date** thereafter. Without an explicit interval, `cropHarvestDay` returns `null` for harvests two and three. A caller supplying an assumed interval must identify it as such.

### Snapshot and plots

`cropPlannerInput.ts` captures one calculation. All groups share a total of 1–90 available plots. Goals can specify Plump, Strange, any King, any Radiant King or a specific Radiant variant. Any King includes Radiant variants. Subtract harvests already credited to each goal from the requested count, down to zero. Each harvest may be credited only once.

For each seed ID, enter seed count, mature transplantable Plump and Strange plants, and amounts to reserve. Plant totals include reserves. All goals for the same crop share the remaining stock after reserves are subtracted once. Missing stock contributes no available units. The snapshot neither imports previous plans nor changes inventory or collection records.

Players have confirmed that success consumes all four plants and failure consumes none. The planner models disjoint 2×2 squares of the same crop. Each needs one Plump plant, one Strange plant and two seeds. With 90 plots, at most 22 squares fit with two plots left. Limited stock can reduce this capacity. Illustrations with overlapping plants do not establish independent attempts.

### Probabilities and sources

`cropPlannerRates.ts` tracks three rates separately for each seed ID. An unknown rate is `null`. An explicit 0% uses zero for that scenario. An `assumption` supplies a percentage. An `observation` supplies successes and attempts. Each observed frequency applies to a sample under matching conditions. Run separate scenarios for different conditions.

| Missing rate | Denominator | Numerator |
| --- | --- | --- |
| Plump (`giant`) | Plants reaching maturity next to the same crop | Plants that became Plump |
| Strange (`alien`) | Plants reaching maturity next to another crop | Plants that became Strange |
| King (`king`) | Actual checks of eligible squares | Kings formed, including Radiant variants |

Record the crop, neighboring plants, watering, fertilizer, date and whether the check was a retry. Flag cases where a check could not be verified. Neighbor bonuses are weights. The 4% and 8% in fertilizer descriptions apply to gold three-star quality. Neither supplies a base rate for these events.

Given a King, ordinary streaks of 0, 1, 2, 3 and 4 give Radiant chances of 10%, 20%, 50%, 60% and 100%. Multiply King formation probability by the conditional Radiant probability and the variant's share of the Radiant pool. For example, with an assumed King rate of 20%, a Radiant chance of 10% and a variant share of 30%, the variant has a 3% chance given a King and a 0.6% chance per square. If the King rate is unknown, the 3% conditional figure remains available while the per-square probability stays unknown.

## Open questions affecting the solver

| Question | How to verify | Impact |
| --- | --- | --- |
| How many resets follow each picking of a three-harvest crop? | Record both actual picking times and the next times the crop can be picked | Later intervals cannot be inferred from the first |
| When can a failed square retry, and can neighboring squares share a check? | Leave the square in place and track daily maturity, layout and results | Consumption rules alone cannot determine retry counts |
| Do different crops share pity, and how are simultaneous checks ordered? | Alternate crops and record streaks before and after each King along with the order of same-day results | Multi-goal priorities may change. Individual chances cannot simply be added |
| When do planting unlocks take effect? | Compare workbench rows 1, 6 and 12 with in-game permissions before and after leveling up | Keep the displayed level. Do not reject goals based on inferred thresholds of 2, 7 and 13 |

These uncertainties can change which allocation finishes sooner. Report known capacity and conditional chances when the inputs needed for an estimate are missing. Identify assumptions alongside any projected duration.
