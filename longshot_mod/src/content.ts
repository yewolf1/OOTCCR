import content from "longshot/content";

const parameters = "BlackboardParamTables/0/";

content.actor({
    id: "RaidingCucco",
    from: "Animal_Cucco",
    components: {
        Blackboard: {
            // The first table defines IsAngry, IsExecuteAngry and HitCount for this actor.
            [parameters + "BlackboardParamBoolArray/0/InitVal"]: true,
            [parameters + "BlackboardParamBoolArray/2/InitVal"]: true,
            [parameters + "BlackboardParamS32Array/0/InitVal"]: 4,
        },
    },
});

content.actor({
    id: "InstantExplosion",
    from: "Item_Bomb",
    components: { Chemical: { "Object/0/InitialDetonate": true } },
});

content.actor({
    id: "ChallengingDarkLink",
    from: "Enemy_MiddleBoss_DarkLink",
    components: {
        Blackboard: {
            // Enter combat on spawn and allow it outside the Water Temple room.
            [parameters + "BlackboardParamBoolArray/5/InitVal"]: true,
            [parameters + "BlackboardParamBoolArray/9/InitVal"]: true,
            [parameters + "BlackboardParamBoolArray/20/InitVal"]: true,
        },
    },
});
