// Minimal test harness that runs under gjs (ES modules) with no dependencies.
const tests = [];
export function test(name, fn) {
    tests.push({name, fn});
}

export const assert = {
    ok(v, msg = 'expected truthy') {
        if (!v)
            throw new Error(msg);
    },
    equal(a, b, msg) {
        if (a !== b)
            throw new Error(`${msg ?? 'not equal'}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
    },
    deepEqual(a, b, msg) {
        if (JSON.stringify(a) !== JSON.stringify(b))
            throw new Error(`${msg ?? 'not deep-equal'}:\n  actual:   ${JSON.stringify(a)}\n  expected: ${JSON.stringify(b)}`);
    },
    async rejects(fn, code, msg) {
        try {
            await fn();
        } catch (e) {
            if (code && e.code !== code)
                throw new Error(`${msg ?? 'wrong error'}: expected code ${code}, got ${e.code} (${e.message})`);
            return e;
        }
        throw new Error(`${msg ?? 'expected rejection'} (${code})`);
    },
    throws(fn, code, msg) {
        try {
            fn();
        } catch (e) {
            if (code && e.code !== code)
                throw new Error(`${msg ?? 'wrong error'}: expected code ${code}, got ${e.code} (${e.message})`);
            return e;
        }
        throw new Error(`${msg ?? 'expected throw'} (${code})`);
    },
};

export async function run(suite) {
    let failed = 0;
    for (const t of tests) {
        try {
            await t.fn();
            print(`ok   - ${suite}: ${t.name}`);
        } catch (e) {
            failed++;
            print(`FAIL - ${suite}: ${t.name}\n       ${e.message}`);
        }
    }
    print(`# ${suite}: ${tests.length - failed}/${tests.length} passed`);
    return failed;
}
