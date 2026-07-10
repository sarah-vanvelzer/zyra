# Zyra — MVP Build Brief

Drop this file in the root of your project as `CLAUDE.md`. Claude Code reads it automatically at the start of every session, so you won't need to re-explain the app each time.

## Vision

Zyra is an attention management system for unfinished intentions — not a to-do list, reminders app, or notes app. The category is "intentions competing for attention."

Old model: user sets a reminder time, system obeys.
Zyra model: user assigns importance, system decides timing.

Everything is just an "item" (renew passport, buy sunscreen, apply to internship). Items have no due date. Instead they have an **attention level** that determines how close they sit to the user's focus right now, and that level drifts automatically based on time, context, and how the user has treated the item — not by the user rescheduling anything. When something is done, it disappears; nothing is ever silently lost, only "less urgent right now."

Not for: strict time-blocking productivity users, people with very few open loops, or people who want AI to act on their behalf. Zyra surfaces — it never decides or acts for the user.

## Product principles (design/build against these)

1. Reduce cognitive load before increasing productivity.
2. Attention is the scarce resource being managed, not time.
3. Automation must always be explainable — no black-box moves.
4. Nothing should ever feel lost, only quieter.
5. The user guides the system; they don't manage it.
6. Adding an item should take as little thought as possible.
7. The interface should feel calm, not demanding.
8. Every feature must reduce decisions, not add them.

## Tech stack

- Expo (React Native) + TypeScript
- Expo Router for navigation (bottom tabs: Home, Add Item, Profile)
- Local persistence only for MVP — no backend. Use `AsyncStorage` or `react-native-mmkv`
- Auth is mocked locally (no real backend call) for MVP

## Design tokens (confirmed exact values)

- Colors: `#F5F5F5` (background), `#FFFFFF` (white), `#000000` (black). No separate gray — every muted/secondary element (placeholder text, deadline value, drift reason tags, secondary subtext, decorative dots) is **black at 50% opacity**, not a distinct hex.
- Borders: solid black, 1–2px, fully rounded pill shapes on buttons/inputs
- Primary action: solid black pill button, white Haskoy Bold text
- Headings ("ZYRA", "WELCOME", "ON YOUR RADAR", "NEW ITEM", "CREATE YOUR ACCOUNT", "APPLY FOR DESIGN INTERNSHIP"): **Bebas Neue** (condensed display font), all caps
- Labels and emphasized text ("Attention Level", "Deadline", "Activity", segmented control text, button labels): **Haskoy Bold**, occasionally **Haskoy ExtraBold** for extra emphasis
- Regular body text (tagline, input placeholders, deadline date value, drift history lines): **Haskoy Regular**
- Priority accent: HIGH segment = solid black fill with white text; unselected LOW/MEDIUM segments = white fill, black outline, black text (no gray fill)
- Note: the ring icon and the floating gray circle seen in the prototype walkthrough recording are screen-recording artifacts (AssistiveTouch icon + tap indicator), not real UI elements — do not build them.

### Font files

Bebas Neue is on Google Fonts (`@expo-google-fonts/bebas-neue` works via `npx expo install`). Haskoy is not — you have local files:

- `BebasNeue-Regular.otf` (or use the Google Fonts package instead)
- `Haskoy-Bold.otf`
- `Haskoy-ExtraBold.otf`
- `Haskoy-Regular.otf` (get this one too — regular body text needs it)

Place all local `.otf` files in `assets/fonts/` in the project root, then load them with `expo-font`'s `useFonts` hook in the root layout before rendering the app.

## Screens (from the Figma prototype)

1. **Splash** — centered "ZYRA" wordmark on lavender background.
2. **Welcome** — "WELCOME" headline, tagline "A home for everything you need to remember, without remembering it.", black "Get Started" pill button pinned to bottom.
3. **Create Account** — "CREATE YOUR ACCOUNT" headline, email field, password field (dot-masked), confirm password field, black "Continue" button, "Already have an account? Log in" link below.
4. **Radar Dashboard (Home)** — "ON YOUR RADAR" headline. Concentric rings (no numeric axis) with black dots at varying distances from center — distance = attention level, not category. Labels observed across walkthroughs: "Finish textbook readings", "Plan Europe trip", "Apply for design internship", "Call Grandma", "Buy birthday gift for mom", "Book dentist appointment", "Get back to school supplies" (this last one sits furthest out — a dormant/low-attention example). A "DRIFTING UP" bottom sheet slides up over the radar with a horizontally swipeable row of cards for the top 2–3 items. Each card shows: item name, a reason tag ("↑ Deadline in 12 days", "↑ Seasonal"), and its level (HIGH/MEDIUM) in caps.
5. **New Item** — back chevron, "NEW ITEM" headline, "What's on your mind?" multiline input, "Attention Level" LOW/MEDIUM/HIGH segmented control (this sets the item's *initial* weight only — see Drift System), "Deadline (Optional)" date field, black "Add to Radar" submit button.
6. **Item Detail modal** — close (X) top-right, item title in display font, "Attention Level" segmented control reflecting current level, "Deadline" value, an **Activity** log (the trust/explainability engine — see below), "View full drift history >" row, and three circular action buttons: Boost (↑, "Show more"), Lower (↓, "Show less"), Completed (✓, "Remove").
7. **Bottom tab bar** — Home, center "+" (Add Item) in a filled black circle, Profile.

## Product mechanics: the drift system

This is the core IP of the app — get this right before polishing anything else.

**Attention level is a computed display state, not just the user's input.** The user only ever sets an *initial* weight (LOW / MEDIUM / HIGH) when creating an item. From there, the system continuously computes each item's real attention score and maps it to one of four visual states:

| State | Meaning | UI |
|---|---|---|
| High | show often | pinned / central, appears in "Drifting Up" |
| Medium | occasionally surfaced | in rotation, mid-radius |
| Low | stored safely | barely visible, outer radius |
| Dormant | archived but alive | hidden unless resurfaced; never deleted |

**Three forces drive drift** (combine into a single `attentionScore`, then map score → `driftDistance` → polar coordinates):

1. **Time pressure** — deadline proximity (sharply pulls inward as a deadline nears) and simple aging (an untouched item slowly gains urgency the longer it sits, so it doesn't get permanently buried).
2. **Attention feedback** — Boost and Lower are not one-time nudges: they adjust a persistent `userWeight` baseline on the item ("increasing baseline gravity"), so the system is learning the user's actual priorities, not just reacting once. Repeated dismissals ("not now") apply a decay penalty. Engaging with similar items nudges related dormant items up slightly.
3. **Dormancy correction** — items ignored for a long time get a small periodic resurfacing bias so nothing gets permanently and silently forgotten.

**Every move must be explainable (trust system).** Whenever `attentionScore` changes, write a `DriftEvent` with a human-readable reason — this reason is what powers both the "Drifting Up" reason tags and the Detail modal's Activity log:

- "↑ deadline in 12 days"
- "↓ ignored 3 times"
- "↑ resurfacing after 30 days"
- "→ stable (no change)"
- "↑ user boosted" / "↓ user lowered"

Map the final `attentionScore` to screen coordinates with a category-based or stable-random angle so items don't overlap:

```
x = xCenter + r * cos(θ)
y = yCenter + r * sin(θ)
```

## Data model (MVP, local only)

```ts
type InitialWeight = "LOW" | "MEDIUM" | "HIGH";
type AttentionState = "HIGH" | "MEDIUM" | "LOW" | "DORMANT";

interface DriftEvent {
  timestamp: string;       // ISO date
  direction: "up" | "down" | "stable";
  reason: string;          // human-readable, shown in Activity log + reason tags
}

interface Item {
  id: string;
  text: string;
  initialWeight: InitialWeight;   // set once at creation
  userWeight: number;             // persistent baseline gravity, adjusted by Boost/Lower
  dismissCount: number;           // "not now" / ignore count, drives decay penalty
  lastInteractionAt: string;      // ISO date, drives dormancy correction
  createdAt: string;              // ISO date
  deadline?: string;              // ISO date, optional
  attentionState: AttentionState; // computed, for UI mapping
  driftHistory: DriftEvent[];
  completed: boolean;
}
```

## Build order (phased — don't build all at once)

**Phase 1 — Foundation**
Expo + TypeScript project, push to GitHub. Hardcode design tokens above. Expo Router with bottom tabs (Home, Add Item, Profile).

**Phase 2 — Local core logic (the radar + drift engine)**
Local storage for items. Implement the three-force drift algorithm and the reason-string generator (trust system) together — the reasons are not cosmetic, they're the receipts for every drift decision. Radar UI with concentric circles. Coordinate mapping helper (polar → screen x/y).

**Phase 3 — Screens & flow**
Welcome + Create Account (mock auth via local state). Radar Dashboard with live dots + swipeable "Drifting Up" sheet showing reason tags. New Item form. Item Detail modal with Activity log (rendered straight from `driftHistory`) and Boost/Lower/Completed actions wired to adjust `userWeight` and `dismissCount`.

**Phase 4 — Testing & polish**
Verify Boost/Lower instantly re-renders dot position and appends a `DriftEvent`. Verify dormant items still exist (never hard-deleted until "Completed") and get occasional resurfacing bias. Export clean SVGs from Figma for home/plus/profile tab icons.

## Explicitly out of scope for MVP

- Real backend/auth, multi-device sync
- Location/season-based context signals (mentioned in the vision as future drift inputs — stub with time + deadline + feedback only for v1)
- "Related item" nudging (engaging with one item slightly boosting similar dormant items) — v2
- Full onboarding personalization / trust-calibration flows

## Validation questions to keep in mind while building

These aren't code tasks, but they should shape what the Activity log and reason tags prioritize showing: will the user trust automatic prioritization enough not to revert to manual reminders? Every drift needs a visible, honest reason — that's the feature that earns trust, not the visual polish.