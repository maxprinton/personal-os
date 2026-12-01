package app.personalos.alarms;

import java.util.Random;

/**
 * BL-136 wake-up puzzle: a new random set every time, whole-number answers you can work out in your head.
 * Each set is 3 easy problems, or 2 medium ones, or 1 harder one. A wrong answer means a new set.
 * × and ÷ come before + and − (the usual order).
 */
final class Puzzle {
    final String[] questions;
    final int[] answers;
    final String level;

    private Puzzle(String level, int n) {
        this.level = level;
        questions = new String[n];
        answers = new int[n];
    }

    static Puzzle make() {
        Random r = new Random();
        int kind = r.nextInt(3);
        Puzzle p;
        if (kind == 0) {
            p = new Puzzle("easy", 3);
            for (int i = 0; i < 3; i++) easy(r, p, i);
        } else if (kind == 1) {
            p = new Puzzle("medium", 2);
            for (int i = 0; i < 2; i++) medium(r, p, i);
        } else {
            p = new Puzzle("harder", 1);
            hard(r, p, 0);
        }
        return p;
    }

    private static int in(Random r, int lo, int hi) {
        return lo + r.nextInt(hi - lo + 1);
    }

    private static void set(Puzzle p, int i, String q, int a) {
        p.questions[i] = q;
        p.answers[i] = a;
    }

    /** 7 + 8, 23 − 9, 6 × 4, 42 ÷ 7 */
    private static void easy(Random r, Puzzle p, int i) {
        switch (r.nextInt(4)) {
            case 0: {
                int a = in(r, 3, 19), b = in(r, 3, 19);
                set(p, i, a + " + " + b, a + b);
                break;
            }
            case 1: {
                int a = in(r, 11, 30), b = in(r, 2, a - 2);
                set(p, i, a + " − " + b, a - b);
                break;
            }
            case 2: {
                int a = in(r, 2, 9), b = in(r, 2, 9);
                set(p, i, a + " × " + b, a * b);
                break;
            }
            default: {
                int b = in(r, 2, 9), q = in(r, 2, 9);
                set(p, i, (b * q) + " ÷ " + b, q);
            }
        }
    }

    /** 12 + 3 × 4, 7 × 6 − 10, (4 + 5) × 3, 8 × 6 ÷ 4 */
    private static void medium(Random r, Puzzle p, int i) {
        switch (r.nextInt(4)) {
            case 0: {
                int a = in(r, 2, 20), b = in(r, 2, 9), c = in(r, 2, 9);
                set(p, i, a + " + " + b + " × " + c, a + b * c);
                break;
            }
            case 1: {
                int a = in(r, 3, 9), b = in(r, 3, 9), c = in(r, 1, Math.min(20, a * b - 1));
                set(p, i, a + " × " + b + " − " + c, a * b - c);
                break;
            }
            case 2: {
                int a = in(r, 2, 9), b = in(r, 2, 9), c = in(r, 2, 5);
                set(p, i, "(" + a + " + " + b + ") × " + c, (a + b) * c);
                break;
            }
            default: {
                int c = in(r, 2, 5), k = in(r, 2, 6), b = in(r, 2, 9);
                int a = c * k;
                set(p, i, a + " × " + b + " ÷ " + c, k * b);
            }
        }
    }

    /** 10 × 10 ÷ 5, (7 + 8) × 4 − 12, 6 × 7 + 4 × 9, (8 × 7 − 6) ÷ 5 */
    private static void hard(Random r, Puzzle p, int i) {
        switch (r.nextInt(4)) {
            case 0: {
                // a × b ÷ c with a whole answer: c divides a × b
                while (true) {
                    int a = in(r, 6, 15), b = in(r, 6, 15), c = in(r, 3, 9);
                    if ((a * b) % c == 0) {
                        set(p, i, a + " × " + b + " ÷ " + c, a * b / c);
                        return;
                    }
                }
            }
            case 1: {
                int a = in(r, 3, 12), b = in(r, 3, 12), c = in(r, 3, 6);
                int d = in(r, 2, Math.min(30, (a + b) * c - 1));
                set(p, i, "(" + a + " + " + b + ") × " + c + " − " + d, (a + b) * c - d);
                break;
            }
            case 2: {
                int a = in(r, 3, 9), b = in(r, 3, 12), c = in(r, 3, 9), d = in(r, 3, 12);
                set(p, i, a + " × " + b + " + " + c + " × " + d, a * b + c * d);
                break;
            }
            default: {
                // (a × b − c) ÷ d = k
                while (true) {
                    int d = in(r, 2, 6), k = in(r, 3, 12), a = in(r, 3, 12), b = in(r, 3, 12);
                    int c = a * b - d * k;
                    if (c >= 1 && c <= 40) {
                        set(p, i, "(" + a + " × " + b + " − " + c + ") ÷ " + d, k);
                        return;
                    }
                }
            }
        }
    }
}
