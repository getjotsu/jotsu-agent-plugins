import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'jotsu-plan-validate');

const task = (id, overrides = {}) => ({
    id, title: `Task ${id}`, status: 'ready', dependencies: [], checks: ['npm run typecheck'],
    brief: { problem: 'Nothing lists notes.', intendedChange: 'Add a notes list.', observableProof: 'The list shows saved notes.' },
    ...overrides,
});
const validPlan = () => ({
    roadmap: {
        schemaVersion: 1, vision: 'A shared notebook for a small team.', status: 'approved', currentGoalId: 'G1',
        goals: [
            { id: 'G1', title: 'Write and find notes', outcome: 'A member writes a note and finds it later.', status: 'active' },
            { id: 'G2', title: 'Share notes', outcome: 'A member shares a note with a teammate.', status: 'proposed' },
        ],
    },
    goals: {
        '01-write-and-find-notes.json': {
            schemaVersion: 1, id: 'G1', title: 'Write and find notes', outcome: 'A member writes a note and finds it later.',
            status: 'active', contract: 'Members create, edit and search notes.', currentTaskId: 'G1-T2',
            acceptanceScenarios: [{ id: 'G1-A1', statement: 'A member saves a note and finds it by a word in it.' }],
            tasks: [task('G1-T1', { status: 'complete' }), task('G1-T2', { status: 'active', dependencies: ['G1-T1'] }),
                task('G1-T3', { dependencies: ['G1-T2'] })],
        },
    },
});

/** Writes the plan into a fresh app directory and runs the validator CLI on it. */
function run(plan) {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-plan-'));
    try {
        mkdirSync(join(root, 'artifacts/plan/goals'), { recursive: true });
        if (plan.roadmap !== undefined) writeFileSync(join(root, 'artifacts/plan/roadmap.json'), JSON.stringify(plan.roadmap, null, 4));
        for (const [name, goal] of Object.entries(plan.goals)) writeFileSync(join(root, 'artifacts/plan/goals', name), JSON.stringify(goal, null, 4));
        try {
            return { code: 0, output: execFileSync(process.execPath, [BIN, root], { encoding: 'utf8', stdio: 'pipe' }) };
        } catch (error) {
            return { code: error.status, output: `${error.stdout}${error.stderr}` };
        }
    } finally { rmSync(root, { force: true, recursive: true }); }
}
const goal1 = (plan) => plan.goals['01-write-and-find-notes.json'];
/** Asserts the validator reports exactly these problems, in order. */
const fails = (plan, ...expected) => {
    const result = run(plan);
    assert.equal(result.code, 1, result.output);
    const reported = result.output.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2));
    assert.deepEqual(reported, expected);
};
const GOAL_FILE = 'artifacts/plan/goals/01-write-and-find-notes.json';
const ROADMAP = 'artifacts/plan/roadmap.json';

test('a valid plan passes', () => {
    const result = run(validPlan());
    assert.deepEqual(result, { code: 0, output: 'Plan is valid.\n' });
});

test('a proposed roadmap with no goal files yet passes', () => {
    const plan = validPlan();
    plan.roadmap.status = 'proposed';
    plan.roadmap.currentGoalId = null;
    plan.roadmap.goals.forEach((goal) => { goal.status = 'proposed'; });
    plan.goals = {};
    assert.equal(run(plan).code, 0);
});

test('a goal set aside as blocked or paused may stay while the next goal is active', () => {
    for (const status of ['blocked', 'paused']) {
        const plan = validPlan();
        plan.roadmap.goals[0].status = status;
        plan.roadmap.goals[1].status = 'active';
        plan.roadmap.currentGoalId = 'G2';
        Object.assign(goal1(plan), { status, currentTaskId: null });
        goal1(plan).tasks[1] = task('G1-T2', { status: 'blocked', blocker: 'Needs a connected email MCP server.', dependencies: ['G1-T1'] });
        plan.goals['02-share-notes.json'] = { ...structuredClone(goal1(validPlan())), id: 'G2', title: 'Share notes',
            outcome: 'A member shares a note with a teammate.', status: 'active', currentTaskId: null,
            acceptanceScenarios: [{ id: 'G2-A1', statement: 'A member shares a note.' }], tasks: [task('G2-T1')] };
        assert.deepEqual(run(plan), { code: 0, output: 'Plan is valid.\n' }, status);
    }
});

test('a complete goal awaiting acceptance stays current', () => {
    const plan = validPlan();
    plan.roadmap.goals[0].status = 'complete';
    Object.assign(goal1(plan), { status: 'complete', currentTaskId: null });
    goal1(plan).tasks.forEach((item) => { item.status = 'complete'; });
    assert.deepEqual(run(plan), { code: 0, output: 'Plan is valid.\n' });
});

test('a missing field fails and names the field and file', () => {
    const plan = validPlan();
    delete goal1(plan).tasks[1].brief.observableProof;
    fails(plan, `${GOAL_FILE}: tasks[1].brief: missing required field observableProof`);
});

test('an unknown field and a wrong type fail', () => {
    const plan = validPlan();
    plan.roadmap.goals[0].priority = 1;
    plan.roadmap.vision = 7;
    fails(plan, `${ROADMAP}: vision: must be string (found integer)`, `${ROADMAP}: goals[0].priority: is not an allowed field`);
});

test('a field named like an Object built-in is still unknown', () => {
    const plan = validPlan();
    plan.roadmap.goals[0].constructor = 'x';
    fails(plan, `${ROADMAP}: goals[0].constructor: is not an allowed field`);
});

test('a duplicate task id fails', () => {
    const plan = validPlan();
    goal1(plan).tasks[2].id = 'G1-T2';
    fails(plan, `${GOAL_FILE}: tasks[2].id: duplicate task id G1-T2`);
});

test('a duplicate goal id fails', () => {
    const plan = validPlan();
    plan.roadmap.goals[1].id = 'G1';
    fails(plan, `${ROADMAP}: goals[1].id: duplicate goal id G1`);
});

test('a dependency cycle fails and shows the cycle', () => {
    const plan = validPlan();
    goal1(plan).tasks[0] = task('G1-T1', { dependencies: ['G1-T3'] });
    goal1(plan).tasks[1].status = 'ready';
    goal1(plan).currentTaskId = null;
    fails(plan, `${GOAL_FILE}: task dependencies form a cycle: G1-T1 -> G1-T3 -> G1-T2 -> G1-T1`);
});

test('a dependency on a missing or foreign task fails', () => {
    const plan = validPlan();
    goal1(plan).tasks[2].dependencies = ['G1-T9'];
    goal1(plan).tasks.push(task('G2-T1'));
    fails(plan, `${GOAL_FILE}: tasks[3].id: G2-T1 must belong to G1 (G1-T<n>)`, `${GOAL_FILE}: G1-T3 depends on G1-T9, which is not a task in G1`);
});

test('a goal status that disagrees with the roadmap fails', () => {
    const plan = validPlan();
    goal1(plan).status = 'paused';
    fails(plan, `${GOAL_FILE}: status: paused disagrees with ${ROADMAP}, which says active`, `${GOAL_FILE}: G1-T2 is active but the goal is paused`);
});

test('a goal file title or outcome that disagrees with the roadmap fails', () => {
    const plan = validPlan();
    goal1(plan).title = 'Notes';
    goal1(plan).outcome = 'Members keep notes.';
    fails(plan, `${GOAL_FILE}: title: disagrees with ${ROADMAP} ("Write and find notes")`,
        `${GOAL_FILE}: outcome: disagrees with ${ROADMAP} ("A member writes a note and finds it later.")`);
});

test('the current goal must have started', () => {
    const plan = validPlan();
    plan.roadmap.goals[0].status = 'accepted';
    Object.assign(goal1(plan), { status: 'accepted', currentTaskId: null });
    goal1(plan).tasks.forEach((item) => { item.status = 'complete'; });
    fails(plan, `${ROADMAP}: currentGoalId: G1 is accepted; set it to null or to a started goal`);
});

test('status rules across tasks and goals fail with the reason', () => {
    const plan = validPlan();
    goal1(plan).tasks[0].status = 'ready';
    fails(plan, `${GOAL_FILE}: G1-T2 is active but its dependency G1-T1 is ready`);

    const complete = validPlan();
    complete.roadmap.goals[0].status = 'complete';
    goal1(complete).status = 'complete';
    fails(complete, `${GOAL_FILE}: G1-T2 is active but the goal is complete`, `${GOAL_FILE}: the goal is complete but G1-T2 is active, G1-T3 is ready`);

    const twoCurrent = validPlan();
    twoCurrent.roadmap.goals[1].status = 'active';
    fails(twoCurrent, `${ROADMAP}: only one goal may be active; G1, G2 are`, `${ROADMAP}: G2 is active but has no goal file in artifacts/plan/goals`);

    const wrongCurrent = validPlan();
    goal1(wrongCurrent).currentTaskId = 'G1-T3';
    fails(wrongCurrent, `${GOAL_FILE}: currentTaskId: must be G1-T2, which is active`);

    const unapproved = validPlan();
    unapproved.roadmap.status = 'proposed';
    fails(unapproved, `${ROADMAP}: G1 is active, but the roadmap is not approved yet`);
});

test('a goal file name must carry its goal number', () => {
    const plan = validPlan();
    plan.goals['02-notes.json'] = goal1(plan);
    delete plan.goals['01-write-and-find-notes.json'];
    fails(plan, 'artifacts/plan/goals/02-notes.json: file name must be <number>-<slug>.json with the number of G1, in lowercase words joined by hyphens (for example 01-write-and-find-notes.json)');
});

test('a missing roadmap and invalid JSON fail clearly', () => {
    fails({ goals: {} }, `${ROADMAP}: file is missing`);
    const root = mkdtempSync(join(tmpdir(), 'jotsu-plan-'));
    try {
        mkdirSync(join(root, 'artifacts/plan/goals'), { recursive: true });
        writeFileSync(join(root, 'artifacts/plan/roadmap.json'), '{ not json');
        let output = '';
        try { execFileSync(process.execPath, [BIN, root], { stdio: 'pipe' }); } catch (error) { output = String(error.stderr); }
        assert.match(output, /artifacts\/plan\/roadmap\.json: is not valid JSON/);
    } finally { rmSync(root, { force: true, recursive: true }); }
});
