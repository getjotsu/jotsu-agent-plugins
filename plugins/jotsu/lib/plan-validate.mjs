import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSchema } from './json-schema.mjs';

const SCHEMA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'schemas');
const ROADMAP = 'artifacts/plan/roadmap.json';
const GOALS = 'artifacts/plan/goals';
/** Goals that may be the current goal: started and not yet accepted. Only one goal may be active. */
const STARTED = new Set(['active', 'paused', 'blocked', 'complete']);

/**
 * Checks an app repository's loop state: each record against its schema, then the rules across records. Returns
 * "<file>: <path>: <message>" errors; an empty list means the plan is valid.
 */
export function validatePlan(root) {
    const registry = Object.fromEntries(['roadmap.schema.json', 'goal.schema.json']
        .map((name) => [name, JSON.parse(readFileSync(join(SCHEMA_DIR, name), 'utf8'))]));
    const errors = [];
    const report = (file, message) => errors.push(`${file}: ${message}`);
    const read = (file) => {
        try { return JSON.parse(readFileSync(join(root, file), 'utf8')); }
        catch (error) { report(file, error.code === 'ENOENT' ? 'file is missing' : `is not valid JSON (${error.message})`); return undefined; }
    };

    const roadmap = read(ROADMAP);
    if (roadmap === undefined) return errors;
    const roadmapErrors = validateSchema(registry, 'roadmap.schema.json', roadmap);
    roadmapErrors.forEach((message) => report(ROADMAP, message));
    let goalFiles = [];
    try { goalFiles = readdirSync(join(root, GOALS)).filter((name) => name.endsWith('.json')).sort(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const goals = [];
    for (const name of goalFiles) {
        const file = `${GOALS}/${name}`;
        const goal = read(file);
        if (goal === undefined) continue;
        const goalErrors = validateSchema(registry, 'goal.schema.json', goal);
        goalErrors.forEach((message) => report(file, message));
        goals.push({ file, name, goal });
    }
    // Rules across records only make sense for records that match their schemas; report those problems first.
    if (errors.length) return errors;
    checkRoadmap(roadmap, goals, report);
    for (const entry of goals) checkGoal(entry, report);
    return errors;
}

function checkRoadmap(roadmap, goals, report) {
    const byId = new Map();
    for (const [index, goal] of roadmap.goals.entries()) {
        if (byId.has(goal.id)) report(ROADMAP, `goals[${index}].id: duplicate goal id ${goal.id}`);
        else byId.set(goal.id, goal);
    }
    if (roadmap.status === 'proposed') {
        for (const goal of roadmap.goals) {
            if (goal.status !== 'proposed') report(ROADMAP, `${goal.id} is ${goal.status}, but the roadmap is not approved yet`);
        }
    }
    const active = roadmap.goals.filter((goal) => goal.status === 'active');
    const current = roadmap.currentGoalId === null ? undefined : byId.get(roadmap.currentGoalId);
    if (active.length > 1) report(ROADMAP, `only one goal may be active; ${active.map((goal) => goal.id).join(', ')} are`);
    if (roadmap.currentGoalId !== null && !current) {
        report(ROADMAP, `currentGoalId: ${roadmap.currentGoalId} is not a goal in the roadmap`);
    } else if (active.length === 1 && roadmap.currentGoalId !== active[0].id) {
        report(ROADMAP, `currentGoalId: must be ${active[0].id}, which is active`);
    } else if (current && !STARTED.has(current.status)) {
        report(ROADMAP, `currentGoalId: ${current.id} is ${current.status}; set it to null or to a started goal`);
    }

    const files = new Map();
    for (const { file, name, goal } of goals) {
        const number = /^(\d+)-[a-z0-9]+(?:-[a-z0-9]+)*\.json$/.exec(name)?.[1];
        if (!number || Number(number) !== Number(goal.id.slice(1))) {
            report(file, `file name must be <number>-<slug>.json with the number of ${goal.id}, in lowercase words joined by hyphens (for example ${goal.id.slice(1).padStart(2, '0')}-${slugify(goal.title)}.json)`);
        }
        if (files.has(goal.id)) report(file, `${goal.id} is also defined by ${files.get(goal.id)}`);
        files.set(goal.id, file);
        const listed = byId.get(goal.id);
        if (!listed) { report(file, `${goal.id} is not a goal in ${ROADMAP}`); continue; }
        if (listed.status !== goal.status) report(file, `status: ${goal.status} disagrees with ${ROADMAP}, which says ${listed.status}`);
        if (listed.title !== goal.title) report(file, `title: disagrees with ${ROADMAP} ("${listed.title}")`);
        if (listed.outcome !== goal.outcome) report(file, `outcome: disagrees with ${ROADMAP} ("${listed.outcome}")`);
    }
    for (const goal of roadmap.goals) {
        if (goal.status !== 'proposed' && !files.has(goal.id)) report(ROADMAP, `${goal.id} is ${goal.status} but has no goal file in ${GOALS}`);
    }
}

function checkGoal({ file, goal }, report) {
    const tasks = new Map();
    for (const [index, task] of goal.tasks.entries()) {
        if (!task.id.startsWith(`${goal.id}-T`)) report(file, `tasks[${index}].id: ${task.id} must belong to ${goal.id} (${goal.id}-T<n>)`);
        if (tasks.has(task.id)) report(file, `tasks[${index}].id: duplicate task id ${task.id}`);
        else tasks.set(task.id, task);
    }
    const scenarios = new Set();
    for (const [index, scenario] of goal.acceptanceScenarios.entries()) {
        if (!scenario.id.startsWith(`${goal.id}-A`)) report(file, `acceptanceScenarios[${index}].id: ${scenario.id} must belong to ${goal.id} (${goal.id}-A<n>)`);
        if (scenarios.has(scenario.id)) report(file, `acceptanceScenarios[${index}].id: duplicate scenario id ${scenario.id}`);
        scenarios.add(scenario.id);
    }
    for (const task of tasks.values()) {
        for (const dependency of task.dependencies) {
            if (dependency === task.id) report(file, `${task.id} depends on itself`);
            else if (!tasks.has(dependency)) report(file, `${task.id} depends on ${dependency}, which is not a task in ${goal.id}`);
            else if (['active', 'complete'].includes(task.status) && tasks.get(dependency).status !== 'complete') {
                report(file, `${task.id} is ${task.status} but its dependency ${dependency} is ${tasks.get(dependency).status}`);
            }
        }
        if (task.status === 'blocked' && !task.blocker) report(file, `${task.id} is blocked but names no blocker`);
    }
    const cycle = findCycle(tasks);
    if (cycle) report(file, `task dependencies form a cycle: ${cycle.join(' -> ')}`);

    const active = [...tasks.values()].filter((task) => task.status === 'active');
    if (active.length > 1) report(file, `only one task may be active; ${active.map((task) => task.id).join(', ')} are`);
    if (goal.currentTaskId !== null && !tasks.has(goal.currentTaskId)) {
        report(file, `currentTaskId: ${goal.currentTaskId} is not a task in ${goal.id}`);
    } else if (active.length === 1 && goal.currentTaskId !== active[0].id) {
        report(file, `currentTaskId: must be ${active[0].id}, which is active`);
    } else if (!active.length && goal.currentTaskId !== null) {
        report(file, `currentTaskId: ${goal.currentTaskId} is ${tasks.get(goal.currentTaskId).status}; set it to null or start the task`);
    }
    if (active.length && goal.status !== 'active') report(file, `${active[0].id} is active but the goal is ${goal.status}`);
    if (goal.status === 'proposed' && goal.tasks.some((task) => task.status === 'complete')) {
        report(file, `the goal is proposed but has complete tasks`);
    }
    if (['complete', 'accepted'].includes(goal.status)) {
        const open = goal.tasks.filter((task) => task.status !== 'complete');
        if (open.length) report(file, `the goal is ${goal.status} but ${open.map((task) => `${task.id} is ${task.status}`).join(', ')}`);
    }
}

function slugify(title) {
    return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'goal';
}

/** Returns one dependency cycle as a list of task ids (first id repeated at the end), or undefined. */
function findCycle(tasks) {
    const state = new Map();
    const stack = [];
    const visit = (id) => {
        state.set(id, 'visiting');
        stack.push(id);
        for (const next of tasks.get(id).dependencies) {
            if (!tasks.has(next) || next === id) continue;
            if (state.get(next) === 'visiting') return [...stack.slice(stack.indexOf(next)), next];
            if (!state.has(next)) { const found = visit(next); if (found) return found; }
        }
        stack.pop();
        state.set(id, 'done');
        return undefined;
    };
    for (const id of tasks.keys()) if (!state.has(id)) { const found = visit(id); if (found) return found; }
    return undefined;
}
