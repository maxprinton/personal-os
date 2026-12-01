package app.personalos.alarms;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextClock;
import android.widget.TextView;
import android.widget.Toast;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * The alarm screen, over the lock screen. Top to bottom: the clock (the one big thing), the block and where
 * this ring is, a checklist you can tick, then the answers: one main button, two quieter choices, and a
 * plain "Silence" line. The wake ring has no silence: "I'm up" opens a short math puzzle and the alarm keeps
 * ringing until it is solved (BL-136); then the morning check-in, where any answer can be left for later.
 */
public class AlarmActivity extends Activity {
    static volatile AlarmActivity instance;

    /** Check-in answers kept across a re-draw (0 = not picked yet). */
    private int pickSleep;
    private int pickMood;
    private int pickEnergy;
    private EditText highlightField;
    private String checkinDate = "";
    private boolean showingCheckin;

    /** BL-136 wake-up puzzle: the current set and how many are solved in a row (kept across re-draws). */
    private static Puzzle puzzle;
    private static int puzzleIdx;
    private EditText puzzleField;

    /** BL-113 fast-tap guard: a Done or Skip tapped before GUARD_MS is a snooze; after GUARD_MAX of them the tap counts for real. */
    private static final long GUARD_MS = 10_000L;
    private static final int GUARD_MAX = 2;
    private long shownAtMs;
    private final Handler guardHandler = new Handler(Looper.getMainLooper());
    private final List<Guard> guards = new ArrayList<>();
    private final Runnable guardTick = new Runnable() {
        @Override
        public void run() {
            if (updateGuards()) guardHandler.postDelayed(this, 1000L);
        }
    };

    /** A guarded button (Done or Skip), the line under it, and what a tap after the countdown does. */
    private static final class Guard {
        final Button button;
        final TextView caption;
        final String label;
        final String outcome;
        final AlarmItem item;

        Guard(Button button, TextView caption, String label, String outcome, AlarmItem item) {
            this.button = button;
            this.caption = caption;
            this.label = label;
            this.outcome = outcome;
            this.item = item;
        }
    }

    private static final String OUTCOME_DONE = "Marks this block done and its habits done.";
    private static final String OUTCOME_SKIP = "Skips it today: its habits are marked skipped, the block is not marked done.";

    /** When the alarm screen last opened (the service checks it a few seconds after the sound starts). */
    static volatile long lastShownMs = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        instance = this;
        lastShownMs = System.currentTimeMillis();
        if (getIntent() == null || !getIntent().getBooleanExtra("checkinOnly", false)) {
            RingLog.add(this, RingLog.OK, "Alarm screen opened.");
        }
        setShowWhenLocked(true);
        setTurnScreenOn(true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        render();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        lastShownMs = System.currentTimeMillis();
        // While the check-in is open, a new intent must not wipe what was picked
        if (showingCheckin && AlarmService.checkinItem != null) return;
        setIntent(intent);
        render();
    }

    @Override
    protected void onDestroy() {
        guardHandler.removeCallbacks(guardTick);
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        // The puzzle can only be left by solving it (the alarm keeps ringing until then)
        if (showingCheckin && AlarmService.checkinItem != null) {
            Toast.makeText(this, "Solve the puzzle to stop the alarm.", Toast.LENGTH_SHORT).show();
            return;
        }
        super.onBackPressed();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void render() {
        getWindow().setStatusBarColor(Ui.BG);
        getWindow().setNavigationBarColor(Ui.BG);
        Intent in = getIntent();
        AlarmItem open = AlarmService.checkinItem;
        if (open != null) {
            renderPuzzle(open);
        } else if (in != null && in.getBooleanExtra("checkinOnly", false)) {
            renderCheckin(in.getStringExtra("checkinDate"), false);
        } else {
            renderAlarm(AlarmItem.from(in));
        }
    }

    // ---- The alarm ------------------------------------------------------------------------------------

    private void renderAlarm(final AlarmItem item) {
        showingCheckin = false;
        guardHandler.removeCallbacks(guardTick);
        guards.clear();
        shownAtMs = SystemClock.elapsedRealtime();
        LinearLayout root = column();
        root.setPadding(dp(20), dp(40), dp(20), dp(20));

        String kicker = item == null ? "Alarm"
                : item.isEnd() ? "Time to wrap up"
                : item.wake ? "Good morning"
                : item.bed ? "Wind down"
                : "Time to start";
        TextView k = Ui.text(this, kicker, 15, Ui.ACCENT, true);
        k.setGravity(Gravity.CENTER);
        root.addView(k, full());

        TextClock clock = new TextClock(this);
        clock.setTextColor(Ui.TEXT);
        clock.setTextSize(76);
        clock.setTypeface(Typeface.create("sans-serif-light", Typeface.NORMAL));
        clock.setGravity(Gravity.CENTER);
        clock.setIncludeFontPadding(false);
        root.addView(clock, full());

        TextView title = Ui.text(this, item == null || item.title.isEmpty() ? "Alarm" : item.title, 26, Ui.TEXT, true);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, dp(6), 0, 0);
        root.addView(title, full());

        String sub = subtitle(item);
        if (!sub.isEmpty()) {
            TextView s = Ui.text(this, sub, 15, Ui.MUTED, false);
            s.setGravity(Gravity.CENTER);
            s.setPadding(0, dp(4), 0, 0);
            root.addView(s, full());
        }

        // The checklist: habits and tasks, tickable; scrolls when long
        LinearLayout card = Ui.card(this, null);
        fillChecklist(card, item);
        ScrollView scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.addView(card);
        LinearLayout.LayoutParams listLp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f);
        listLp.topMargin = dp(20);
        listLp.bottomMargin = dp(16);
        root.addView(scroll, listLp);

        addAnswers(root, item);
        setContentView(root);
        if (!guards.isEmpty()) {
            updateGuards();
            guardHandler.postDelayed(guardTick, 1000L);
        }
    }

    /** "06:00 to 07:00, starts in 5 min, ring 2 of 4". */
    private String subtitle(AlarmItem item) {
        if (item == null) return "";
        StringBuilder sb = new StringBuilder();
        if (!item.start.isEmpty()) sb.append(item.start).append(item.end.isEmpty() ? "" : " to " + item.end);
        String when = item.whenLabel(System.currentTimeMillis());
        if (!when.isEmpty()) sb.append(sb.length() > 0 ? ", " : "").append(sb.length() > 0 ? lower(when) : when);
        String ring = item.ringLabel();
        if (!ring.isEmpty()) sb.append(sb.length() > 0 ? ", " : "").append(sb.length() > 0 ? lower(ring) : ring);
        return sb.toString();
    }

    private static String lower(String s) {
        return s.isEmpty() ? s : Character.toLowerCase(s.charAt(0)) + s.substring(1);
    }

    private void fillChecklist(LinearLayout card, final AlarmItem item) {
        List<AlarmItem.Tick> ticks = item == null ? null : item.ticks();
        if (ticks != null && !ticks.isEmpty()) {
            boolean habitsHeading = false;
            boolean tasksHeading = false;
            for (final AlarmItem.Tick t : ticks) {
                if (t.isHabit && !habitsHeading) {
                    card.addView(heading("Habits", card.getChildCount() == 0));
                    habitsHeading = true;
                }
                if (!t.isHabit && !tasksHeading) {
                    card.addView(heading("Tasks", card.getChildCount() == 0));
                    tasksHeading = true;
                }
                card.addView(tickRow(item, t));
            }
            return;
        }
        // An older Personal OS sends only names: show them, without ticking
        String details = item == null ? "" : item.details();
        String msg = !details.isEmpty() ? details
                : item != null && item.id.equals("test") && !item.note.isEmpty() ? item.note
                : "Nothing to tick in this block.";
        card.addView(Ui.text(this, msg, 16, Ui.MUTED, false));
    }

    private TextView heading(String text, boolean first) {
        TextView h = Ui.text(this, text, 13, Ui.MUTED, true);
        h.setPadding(0, first ? 0 : dp(14), 0, dp(4));
        return h;
    }

    /** One habit or task: a round box and its name. Tapping ticks it at once and tells Personal OS. */
    private View tickRow(final AlarmItem item, final AlarmItem.Tick t) {
        final String key = item.occurrenceId + ":" + t.id;
        final LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(48));
        row.setPadding(0, dp(4), 0, dp(4));
        final TextView box = new TextView(this);
        box.setGravity(Gravity.CENTER);
        box.setTextColor(Ui.BG);
        box.setTextSize(15);
        box.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams boxLp = new LinearLayout.LayoutParams(dp(28), dp(28));
        boxLp.rightMargin = dp(14);
        row.addView(box, boxLp);
        final TextView name = Ui.text(this, t.name, 18, Ui.TEXT, false);
        row.addView(name, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        styleTick(box, name, Prefs.ticked(this, key));
        row.setOnClickListener(v -> {
            boolean now = !Prefs.ticked(this, key);
            Prefs.setTicked(this, key, now);
            styleTick(box, name, now);
            Answers.tick(this, item, t, now);
        });
        row.setContentDescription((t.isHabit ? "Habit " : "Task ") + t.name);
        return row;
    }

    private void styleTick(TextView box, TextView name, boolean on) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        if (on) {
            g.setColor(Ui.OK);
        } else {
            g.setColor(0x00000000);
            g.setStroke(dp(2), Ui.MUTED);
        }
        box.setBackground(g);
        box.setText(on ? "✓" : "");
        name.setTextColor(on ? Ui.MUTED : Ui.TEXT);
        name.setPaintFlags(on ? name.getPaintFlags() | android.graphics.Paint.STRIKE_THRU_TEXT_FLAG
                : name.getPaintFlags() & ~android.graphics.Paint.STRIKE_THRU_TEXT_FLAG);
    }

    /** One main answer, two quieter ones, and a plain silence/snooze line. */
    private void addAnswers(LinearLayout root, final AlarmItem item) {
        if (item == null) {
            root.addView(bigButton("Dismiss", v -> sendAnswer(null, Answers.DISMISS, false)), fullHeight(64));
            return;
        }
        // BL-136: the wake ring always goes through the puzzle (no silence, no snooze)
        boolean needsCheckin = item.needsPuzzle();
        String main = AlarmService.ackLabel(item);
        if (needsCheckin) {
            // "I'm up" opens the check-in; the rooster goes on until it is saved
            root.addView(bigButton(main, v -> {
                Intent i = new Intent(this, AlarmService.class).setAction(AlarmService.ACTION_CHECKIN_START);
                item.putInto(i);
                startService(i);
                AlarmService.checkinItem = item;
                puzzle = null;
                renderPuzzle(item);
            }), fullHeight(64));
            TextView hint = Ui.text(this, "Then solve a quick math puzzle to stop the alarm.", 14, Ui.MUTED, false);
            hint.setGravity(Gravity.CENTER);
            hint.setPadding(0, dp(8), 0, 0);
            root.addView(hint, full());
        } else {
            // BL-113: on the end rings the main button is Done, which is guarded
            final boolean guardMain = item.isEnd() && !item.occurrenceId.isEmpty();
            Button mainBtn = bigButton(main, v -> {
                if (guardMain) guardedTap(item, AlarmService.defaultAnswer(item), "done");
                else sendAnswer(item, AlarmService.defaultAnswer(item), false);
            });
            root.addView(mainBtn, fullHeight(64));
            if (guardMain) {
                TextView cap = caption();
                root.addView(cap, full());
                guards.add(new Guard(mainBtn, cap, main, OUTCOME_DONE, item));
            }
            if (!item.occurrenceId.isEmpty()) {
                if (item.isEnd()) {
                    root.addView(pair("Partial", v -> sendAnswer(item, Answers.PARTIAL, false),
                            "Didn't do it", v -> sendAnswer(item, Answers.NOT_DONE, false)), rowParams());
                } else if (item.bed) {
                    LinearLayout p = pair("Going to sleep now", v -> sendAnswer(item, Answers.STARTED, true),
                            "Skip tonight", v -> guardedTap(item, Answers.SKIP, "skip"));
                    root.addView(p, rowParams());
                    TextView cap = caption();
                    root.addView(captionRow(null, cap), full());
                    guards.add(new Guard((Button) p.getChildAt(1), cap, "Skip tonight", OUTCOME_SKIP, item));
                } else {
                    LinearLayout p = pair("Skip today", v -> guardedTap(item, Answers.SKIP, "skip"),
                            "Already done", v -> sendAnswer(item, Answers.ALREADY_DONE, false));
                    root.addView(p, rowParams());
                    TextView cap = caption();
                    root.addView(captionRow(cap, null), full());
                    guards.add(new Guard((Button) p.getChildAt(0), cap, "Skip today", OUTCOME_SKIP, item));
                }
            }
        }
        String quiet = AlarmService.secondLabel(item);
        if (quiet != null) {
            TextView q = Ui.text(this, quiet, 16, Ui.MUTED, true);
            q.setGravity(Gravity.CENTER);
            q.setMinHeight(dp(48));
            q.setPadding(0, dp(12), 0, 0);
            q.setOnClickListener(v -> {
                Intent i = new Intent(this, AlarmService.class).setAction(AlarmService.ACTION_SNOOZE);
                item.putInto(i);
                startService(i);
            });
            root.addView(q, full());
        }
    }

    /** BL-113: a Done or Skip tap before the countdown ends is a real 10-minute snooze (at most GUARD_MAX per ring). */
    private void guardedTap(AlarmItem item, String answer, String tapped) {
        boolean counting = SystemClock.elapsedRealtime() - shownAtMs < GUARD_MS;
        if (counting && Prefs.fastCount(this, item.ringKey()) < GUARD_MAX) {
            Intent i = new Intent(this, AlarmService.class).setAction(AlarmService.ACTION_FAST_SNOOZE).putExtra("tapped", tapped);
            item.putInto(i);
            startService(i);
            Toast.makeText(this, "Too quick: snoozed " + AlarmService.SNOOZE_MINUTES + " min. It rings again.", Toast.LENGTH_SHORT).show();
        } else {
            sendAnswer(item, answer, false);
        }
    }

    /** Updates the countdown on every guarded button and the line under it. Returns true while it is still counting. */
    private boolean updateGuards() {
        long left = GUARD_MS - (SystemClock.elapsedRealtime() - shownAtMs);
        boolean counting = left > 0;
        int secs = (int) Math.ceil(left / 1000.0);
        for (Guard g : guards) {
            boolean active = counting && Prefs.fastCount(this, g.item.ringKey()) < GUARD_MAX;
            g.button.setText(active ? g.label + " (" + secs + ")" : g.label);
            g.caption.setText(active
                    ? "In " + secs + " s: " + lower(g.outcome) + " Before that, a tap is a snooze: it rings again in "
                            + AlarmService.SNOOZE_MINUTES + " min."
                    : g.outcome);
        }
        return counting;
    }

    private TextView caption() {
        TextView t = Ui.text(this, "", 13, Ui.MUTED, false);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(4), dp(6), dp(4), 0);
        return t;
    }

    /** Lines under a pair of buttons: the left and the right one, either may be missing. */
    private LinearLayout captionRow(TextView left, TextView right) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        rp.leftMargin = dp(10);
        row.addView(left != null ? left : new TextView(this), lp);
        row.addView(right != null ? right : new TextView(this), rp);
        return row;
    }

    private void sendAnswer(AlarmItem item, String answer, boolean sleptNow) {
        Intent i = new Intent(this, AlarmService.class).setAction(AlarmService.ACTION_ACK).putExtra("answer", answer);
        if (sleptNow) i.putExtra("sleptNow", true);
        if (item != null) item.putInto(i);
        startService(i);
        // BL-136: "Started" (a block's start) and "Done" / "Partial" (its end) open that block's page in Personal OS.
        // Not on the wake-up (check-in) or the sleep routine (no phone at bedtime).
        if (item != null && !item.occurrenceId.isEmpty() && !item.wake && !item.bed
                && (Answers.STARTED.equals(answer) || Answers.DONE.equals(answer) || Answers.PARTIAL.equals(answer))) {
            openBlockPage(item);
        }
    }

    /** Opens {address}/block/{occurrence} with Android: the installed Personal OS web app takes it when it is there. */
    private void openBlockPage(AlarmItem item) {
        String base = Prefs.baseUrl(this);
        if (base.isEmpty()) return;
        try {
            Intent v = new Intent(Intent.ACTION_VIEW, Uri.parse(base + "/block/" + item.occurrenceId));
            v.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(v);
        } catch (Exception ignored) {
            // No app can open links: the answer was still sent
        }
    }

    // ---- The morning check-in --------------------------------------------------------------------------

    /** BL-136: the wake-up puzzle. 3 easy, 2 medium or 1 harder problem; a wrong answer starts a new set. */
    private void renderPuzzle(AlarmItem item) {
        showingCheckin = true;
        checkinDate = item == null || item.date == null ? "" : item.date;
        if (puzzle == null) {
            puzzle = Puzzle.make();
            puzzleIdx = 0;
        }
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Ui.BG);
        scroll.setFillViewport(true);
        LinearLayout root = column();
        root.setPadding(dp(20), dp(36), dp(20), dp(24));
        scroll.addView(root);

        root.addView(Ui.text(this, "Wake up 🧠", 30, Ui.TEXT, true));
        int n = puzzle.answers.length;
        String what = n == 1 ? "this one" : "these " + n + " in a row";
        root.addView(Ui.text(this, "Solve " + what + " to stop the alarm. A wrong answer gives you a new set.", 15, Ui.WARN, false));

        LinearLayout card = Ui.card(this, null);
        card.addView(Ui.text(this, "Problem " + (puzzleIdx + 1) + " of " + n + " · " + puzzle.level, 14, Ui.MUTED, false));
        String question = puzzle.questions[puzzleIdx];
        TextView q = Ui.text(this, question + " = ?", 34, Ui.TEXT, true);
        q.setGravity(Gravity.CENTER);
        q.setPadding(0, dp(18), 0, dp(18));
        card.addView(q, full());
        boolean mixed = (question.contains("×") || question.contains("÷")) && (question.contains("+") || question.contains("−"));
        if (mixed) {
            TextView rule = Ui.text(this, "× and ÷ come before + and −.", 13, Ui.MUTED, false);
            rule.setGravity(Gravity.CENTER);
            card.addView(rule, full());
        }
        puzzleField = Ui.field(this, "Answer", false);
        puzzleField.setInputType(InputType.TYPE_CLASS_NUMBER);
        puzzleField.setTextSize(26);
        puzzleField.setGravity(Gravity.CENTER);
        puzzleField.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
        puzzleField.setOnEditorActionListener((v, actionId, ev) -> {
            checkPuzzle(item);
            return true;
        });
        card.addView(puzzleField, Ui.wrap(this, 12));
        root.addView(card, Ui.wrap(this, 20));

        Button check = Ui.button(this, "Check", true, v -> checkPuzzle(item));
        check.setTextSize(19);
        root.addView(check, withTop(fullHeight(64), 16));
        setContentView(scroll);
        puzzleField.requestFocus();
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
    }

    private void checkPuzzle(AlarmItem item) {
        if (puzzle == null || puzzleField == null) return;
        String typed = puzzleField.getText().toString().trim();
        if (typed.isEmpty()) {
            Toast.makeText(this, "Type your answer first.", Toast.LENGTH_SHORT).show();
            return;
        }
        int value;
        try {
            value = Integer.parseInt(typed);
        } catch (NumberFormatException e) {
            value = Integer.MIN_VALUE;
        }
        if (value != puzzle.answers[puzzleIdx]) {
            String was = puzzle.questions[puzzleIdx] + " = " + puzzle.answers[puzzleIdx];
            puzzle = Puzzle.make();
            puzzleIdx = 0;
            Toast.makeText(this, "Not quite (" + was + "). New set.", Toast.LENGTH_LONG).show();
            renderPuzzle(item);
            return;
        }
        puzzleIdx++;
        if (puzzleIdx < puzzle.answers.length) {
            renderPuzzle(item);
            return;
        }
        // Solved: the wake-up time is now, and the alarm stops
        puzzle = null;
        puzzleIdx = 0;
        Intent i = new Intent(this, AlarmService.class).setAction(AlarmService.ACTION_WOKE_UP);
        if (item != null) item.putInto(i);
        startService(i);
        if (item != null && !item.wake) {
            // A puzzle ring of a block (the end of the nap): no check-in
            Toast.makeText(this, "You're up ✅", Toast.LENGTH_SHORT).show();
            showingCheckin = false;
            finish();
            return;
        }
        Prefs.setWokeAt(this, System.currentTimeMillis());
        Toast.makeText(this, "You're up. Good morning ☀️", Toast.LENGTH_SHORT).show();
        if (checkinComplete(checkinDate)) {
            showingCheckin = false;
            finish();
            return;
        }
        renderCheckin(checkinDate, false);
    }

    /** This morning from Personal OS, when it is about this day (else empty). */
    private org.json.JSONObject morningFor(String date) {
        org.json.JSONObject m = Prefs.morning(this);
        return date != null && date.equals(m.optString("date", "")) ? m : new org.json.JSONObject();
    }

    /** A check-in answer for the day: given on this phone, else already in Personal OS (Telegram, earlier), else 0. */
    private int knownAnswer(String date, String key, String serverKey) {
        int mine = Prefs.checkinAnswer(this, date, key);
        return mine > 0 ? mine : morningFor(date).optInt(serverKey, 0);
    }

    private boolean checkinComplete(String date) {
        return Prefs.checkinDone(this, date)
                || (knownAnswer(date, "sleep", "sleepQuality") > 0 && knownAnswer(date, "mood", "mood") > 0
                && knownAnswer(date, "energy", "energy") > 0);
    }

    /** The morning check-in. Every answer is optional: what you leave blank comes back later with the rest filled in. */
    private void renderCheckin(String date, final boolean ringing) {
        showingCheckin = true;
        checkinDate = date == null || date.isEmpty() ? new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date()) : date;
        if (pickSleep == 0) pickSleep = knownAnswer(checkinDate, "sleep", "sleepQuality");
        if (pickMood == 0) pickMood = knownAnswer(checkinDate, "mood", "mood");
        if (pickEnergy == 0) pickEnergy = knownAnswer(checkinDate, "energy", "energy");
        String keptHighlight = highlightField == null ? "" : highlightField.getText().toString();
        if (keptHighlight.isEmpty()) keptHighlight = Prefs.checkinHighlight(this, checkinDate);
        if (keptHighlight.isEmpty()) keptHighlight = morningFor(checkinDate).optString("highlight", "");

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Ui.BG);
        scroll.setFillViewport(true);
        LinearLayout root = column();
        root.setPadding(dp(20), dp(36), dp(20), dp(24));
        scroll.addView(root);

        root.addView(Ui.text(this, "Good morning", 30, Ui.TEXT, true));
        // First: last night's bedtime, so you can judge how you feel
        TextView s = Ui.text(this, sleepLine(), 16, Ui.TEXT, true);
        s.setPadding(0, dp(6), 0, dp(2));
        root.addView(s);
        root.addView(Ui.text(this, "Answer what you want now. Anything left blank waits on the app's home screen.", 14, Ui.MUTED, false));

        LinearLayout card = Ui.card(this, null);
        addScale(card, "How did you sleep?", "1 = badly, 5 = great", 5, pickSleep, n -> pickSleep = n);
        addScale(card, "Mood", "1 = low, 10 = great", 10, pickMood, n -> pickMood = n);
        addScale(card, "Energy", "1 = drained, 10 = full", 10, pickEnergy, n -> pickEnergy = n);
        TextView hl = Ui.text(this, "Yesterday's highlight", 16, Ui.TEXT, true);
        hl.setPadding(0, dp(18), 0, dp(2));
        card.addView(hl);
        card.addView(Ui.text(this, "Optional. The best or most important thing that happened.", 13, Ui.MUTED, false));
        highlightField = Ui.field(this, "Finished the alarm app", false);
        highlightField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        highlightField.setText(keptHighlight);
        card.addView(highlightField, Ui.wrap(this, 8));
        root.addView(card, Ui.wrap(this, 20));

        final Button save = Ui.button(this, "Save", true, v -> saveCheckin());
        save.setTextSize(19);
        root.addView(save, withTop(fullHeight(64), 20));
        TextView later = Ui.text(this, "Later", 16, Ui.MUTED, true);
        later.setGravity(Gravity.CENTER);
        later.setMinHeight(dp(48));
        later.setPadding(0, dp(12), 0, 0);
        later.setOnClickListener(v -> {
            if (!checkinComplete(checkinDate)) Prefs.setCheckinPending(this, checkinDate);
            showingCheckin = false;
            finish();
        });
        root.addView(later, full());
        setContentView(scroll);
    }

    interface Pick {
        void set(int n);
    }

    /** A question with a row (or two rows of 5) of number buttons. */
    private void addScale(LinearLayout card, String question, String hint, int max, int picked, final Pick onPick) {
        TextView q = Ui.text(this, question, 16, Ui.TEXT, true);
        q.setPadding(0, card.getChildCount() == 0 ? 0 : dp(18), 0, dp(2));
        card.addView(q);
        card.addView(Ui.text(this, hint, 13, Ui.MUTED, false));
        final LinearLayout group = column();
        LinearLayout row = null;
        final TextView[] chips = new TextView[max + 1];
        for (int n = 1; n <= max; n++) {
            if ((n - 1) % 5 == 0) {
                row = new LinearLayout(this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                LinearLayout.LayoutParams rp = full();
                rp.topMargin = dp(8);
                group.addView(row, rp);
            }
            final int value = n;
            TextView chip = Ui.text(this, String.valueOf(n), 18, Ui.TEXT, true);
            chip.setGravity(Gravity.CENTER);
            chip.setContentDescription(question + " " + n);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(0, dp(48), 1f);
            if ((n - 1) % 5 != 0) cp.leftMargin = dp(8);
            row.addView(chip, cp);
            chips[n] = chip;
            chip.setOnClickListener(v -> {
                onPick.set(value);
                for (int i = 1; i <= max; i++) styleChip(chips[i], i == value);
            });
            styleChip(chip, n == picked);
        }
        card.addView(group, full());
    }

    private void styleChip(TextView chip, boolean on) {
        chip.setBackground(on ? Ui.round(this, Ui.ACCENT, 12) : Ui.round(this, Ui.CARD_HI, 12));
        chip.setTextColor(on ? 0xFFFFFFFF : Ui.TEXT);
    }

    /** "You went to sleep at 00:45 · up at 06:02: 5 h 17 min of sleep". Personal OS knows every tap; this phone is the backup. */
    private String sleepLine() {
        long now = System.currentTimeMillis();
        org.json.JSONObject m = morningFor(checkinDate);
        long slept = m.optLong("bedtimeMs", 0L);
        long local = Prefs.sleptAt(this);
        if (local > 0 && now - local < 18 * 3600_000L && local > slept) slept = local;
        if (slept > 0 && now - slept > 20 * 3600_000L) slept = 0;
        long woke = Prefs.wokeAt(this);
        if (!(woke > 0 && now - woke < 14 * 3600_000L)) woke = m.optLong("wakeMs", 0L);
        SimpleDateFormat hm = new SimpleDateFormat("HH:mm", Locale.getDefault());
        if (slept <= 0) return "😴 No bedtime saved for last night.";
        String line = "😴 You went to sleep at " + hm.format(new Date(slept));
        if (woke > slept) {
            long min = (woke - slept) / 60000;
            line += " · up at " + hm.format(new Date(woke)) + ": " + (min / 60) + " h " + (min % 60) + " min of sleep";
        }
        return line;
    }

    private void saveCheckin() {
        String highlight = highlightField == null ? "" : highlightField.getText().toString().trim();
        if (pickSleep == 0 && pickMood == 0 && pickEnergy == 0 && highlight.isEmpty()) {
            Toast.makeText(this, "Nothing picked yet. Tap Later to leave it for now.", Toast.LENGTH_SHORT).show();
            return;
        }
        Answers.checkin(this, checkinDate, pickMood, pickEnergy, pickSleep, highlight);
        Prefs.setCheckinAnswers(this, checkinDate, pickMood, pickEnergy, pickSleep, highlight);
        showingCheckin = false;
        if (pickSleep > 0 && pickMood > 0 && pickEnergy > 0) {
            Prefs.setCheckinDone(this, checkinDate);
            Toast.makeText(this, "Check-in saved. Have a good day.", Toast.LENGTH_SHORT).show();
        } else {
            Prefs.setCheckinPending(this, checkinDate);
            Toast.makeText(this, "Saved. The blank ones wait on the home screen.", Toast.LENGTH_SHORT).show();
        }
        finish();
    }

    // ---- Small layout helpers ----------------------------------------------------------------------------

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setBackgroundColor(Ui.BG);
        return l;
    }

    private LinearLayout.LayoutParams full() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    }

    private LinearLayout.LayoutParams fullHeight(int heightDp) {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(heightDp));
    }

    private LinearLayout.LayoutParams withTop(LinearLayout.LayoutParams p, int topDp) {
        p.topMargin = dp(topDp);
        return p;
    }

    private LinearLayout.LayoutParams rowParams() {
        LinearLayout.LayoutParams p = full();
        p.topMargin = dp(10);
        return p;
    }

    private Button bigButton(String label, View.OnClickListener l) {
        Button b = Ui.button(this, label, true, l);
        b.setTextSize(20);
        return b;
    }

    /** Two equal, quieter buttons side by side. */
    private LinearLayout pair(String left, View.OnClickListener onLeft, String right, View.OnClickListener onRight) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        Button a = Ui.button(this, left, false, onLeft);
        Button b = Ui.button(this, right, false, onRight);
        LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(0, dp(54), 1f);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(0, dp(54), 1f);
        bp.leftMargin = dp(10);
        row.addView(a, ap);
        row.addView(b, bp);
        return row;
    }
}
