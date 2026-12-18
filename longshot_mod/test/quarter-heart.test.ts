import { applyQuarterHeart } from "../src/health.ts";

export default {
    "requests an absolute life value of one quarter-heart": (_game, assert) => {
        const writes: { life: number }[] = [];
        const write = (changes: { life: number }) => {
            writes.push(changes);
            return true;
        };
        assert.equal(applyQuarterHeart(12, write).status, "pending");
        assert.equal(applyQuarterHeart(1, write).status, "already_applied");
        assert.equal(applyQuarterHeart(0, write).status, "unavailable");
        assert.deepEqual(writes, [{ life: 1 }]);
    },
};
