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
            tasks: [task('G1-T1', { status: 'complete', commit: 'abc1234' }), task('G1-T2', { status: 'active', dependencies: ['G1-T1'] }),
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
const fails = (plan, ...messages) => {
    const result = run(plan);
    assert.equal(result.code, 1, result.output);
    for (const message of messages) assert.ok(result.output.includes(message), `expected "${message}" in:\n${result.output}`);
};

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

test('a missing field fails and names the field and file', () => {
    const plan = validPlan();
    delete goal1(plan).tasks[1].brief.observableProof;
    fails(plan, 'artifacts/plan/goals/01-write-and-find-notes.json: tasks[1].brief: missing required field observableProof');
});

test('an unknown field and a wrong type fail', () => {
    const plan = validPlan();
    plan.roadmap.goals[0].priority = 1;
    plan.roadmap.vision = 7;
    fails(plan, 'goals[0].priority: is not an allowed field', 'vision: must be string (found integer)');
});

test('a duplicate task id fails', () => {
    const plan = validPlan();
    goal1(plan).tasks[2].id = 'G1-T2';
    fails(plan, 'tasks[2].id: duplicate task id G1-T2');
});

test('a duplicate goal id fails', () => {
    const plan = validPlan();
    plan.roadmap.goals[1].id = 'G1';
    fails(plan, 'goals[1].id: duplicate goal id G1');
});

test('a dependency cycle fails and shows the cycle', () => {
    const plan = validPlan();
    goal1(plan).tasks[0] = task('G1-T1', { dependencies: ['G1-T3'] });
    goal1(plan).tasks[1].status = 'ready';
    goal1(plan).currentTaskId = null;
    fails(plan, 'task dependencies form a cycle: G1-T1 -> G1-T3 -> G1-T2 -> G1-T1');
});

test('a dependency on a missing or foreign task fails', () => {
    const plan = validPlan();
    goal1(plan).tasks[2].dependencies = ['G1-T9'];
    goal1(plan).tasks.push(task('G2-T1'));
    fails(plan, 'G1-T3 depends on G1-T9, which is not a task in G1', 'G2-T1 must belong to G1');
});

test('a goal status that disagrees with the roadmap fails', () => {
    const plan = validPlan();
    goal1(plan).status = 'paused';
    fails(plan, 'status: paused disagrees with artifacts/plan/roadmap.json, which says active');
});

test('status rules across tasks and goals fail with the reason', () => {
    const plan = validPlan();
    goal1(plan).tasks[0].status = 'ready';
    fails(plan, 'G1-T2 is active but its dependency G1-T1 is ready');

    const complete = validPlan();
    complete.roadmap.goals[0].status = 'complete';
    goal1(complete).status = 'complete';
    fails(complete, 'the goal is complete but G1-T2 is active, G1-T3 is ready', 'G1-T2 is active but the goal is complete');

    const twoCurrent = validPlan();
    twoCurrent.roadmap.goals[1].status = 'active';
    fails(twoCurrent, 'only one goal may be current; G1 is active, G2 is active', 'G2 is active but has no goal file');

    const wrongCurrent = validPlan();
    goal1(wrongCurrent).currentTaskId = 'G1-T3';
    fails(wrongCurrent, 'currentTaskId: must be G1-T2, which is active');

    const unapproved = validPlan();
    unapproved.roadmap.status = 'proposed';
    fails(unapproved, 'G1 is active, but the roadmap is not approved yet');

    const noCommit = validPlan();
    delete goal1(noCommit).tasks[0].commit;
    fails(noCommit, 'G1-T1 is complete but records no commit');
});

test('a goal file name must carry its goal number', () => {
    const plan = validPlan();
    plan.goals['02-notes.json'] = goal1(plan);
    delete plan.goals['01-write-and-find-notes.json'];
    fails(plan, 'file name must be <number>-<slug>.json with the number of G1 (for example 01-notes.json)');
});

test('a missing roadmap and invalid JSON fail clearly', () => {
    fails({ goals: {} }, 'artifacts/plan/roadmap.json: file is missing');
    const root = mkdtempSync(join(tmpdir(), 'jotsu-plan-'));
    try {
        mkdirSync(join(root, 'artifacts/plan/goals'), { recursive: true });
        writeFileSync(join(root, 'artifacts/plan/roadmap.json'), '{ not json');
        let output = '';
        try { execFileSync(process.execPath, [BIN, root], { stdio: 'pipe' }); } catch (error) { output = String(error.stderr); }
        assert.match(output, /artifacts\/plan\/roadmap\.json: is not valid JSON/);
    } finally { rmSync(root, { force: true, recursive: true }); }
});
