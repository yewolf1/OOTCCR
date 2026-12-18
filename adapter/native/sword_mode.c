/* Included by Longshot v4.1.0's Windows host at GAME_PHASE_ACQUIRE.
 * The addresses are for the guest image validated by OOTCCR's stable host.
 */
#include "game_call.h"
#include "game_host.h"

static uint64_t sword_pointer(uint64_t address) {
    const uint64_t *value = address >= 0x80000000 ? hos_guest_word(address, 8) : NULL;
    return value && *value >= 0x80000000 ? *value : 0;
}

static const char *sword_current(void) {
    uint64_t manager = sword_pointer(sword_pointer(0x84c9e180));
    struct StringRows {
        uint32_t count, pad;
        uint64_t rows, index;
        uint32_t reserved, index_count;
    };
    const struct StringRows *table = manager ? hos_guest_bytes(manager + 1552, sizeof *table) : NULL;
    if (!table || !table->count || table->count >= 500000 ||
        !table->index_count || table->index_count >= 1000000) return NULL;
    const uint32_t equip_weapon = 0xa95a3521;
    for (uint32_t collision = 0; collision < 256; collision++) {
        uint32_t slot = (equip_weapon + collision) % table->index_count;
        const uint32_t *entry = hos_guest_bytes(table->index + 8ULL * slot, 8);
        if (!entry || !entry[0]) return NULL;
        if (entry[0] == equip_weapon && entry[1] < table->count) {
            uint64_t row = table->rows + 264ULL * entry[1];
            uint64_t name = sword_pointer(row + 0x68);
            const char *text = name == row + 0x74 ? hos_guest_bytes(name, 64) : NULL;
            return text && memchr(text, 0, 64) ? text : NULL;
        }
    }
    return NULL;
}

static int sword_assign(Ctx *ctx, int age, const char *before, const char *target) {
    uint64_t pouch = sword_pointer(sword_pointer(0x84c9e0d0));
    uint64_t state = sword_pointer(sword_pointer(0x84c9e2a8));
    const uint8_t *current_age = state ? hos_guest_bytes(state + 1472, 1) : NULL;
    if (!ctx || !pouch || !current_age || *current_age != age ||
        game_menu_up() || game_loading() || !game_has(0x80a9acd0) ||
        !game_has(0x833cc230) || !game_has(0x833c6a40)) {
        hos_log("OOTCCR sword: context refused (%d %d %d %d %d %d %d)",
            !!ctx, !!pouch, current_age ? *current_age : -1, age, game_menu_up(), game_loading(),
            game_has(0x80a9acd0) && game_has(0x833cc230) && game_has(0x833c6a40));
        return 0;
    }

    const char *current = sword_current();
    if (!current || strcmp(current, before)) return 0;
    if (!strcmp(current, target)) return 1;

    int equip = *target != 0;
    const char *name = equip ? target : before;
    uint64_t frame = (ctx->x[31] - 80) & ~15ULL;
    if (!hos_guest_bytes(frame, 80)) return 0;
    uint8_t data[80] = {0};
    uint64_t name_address = frame + 12;
    uint32_t capacity = 64;
    memcpy(data, &name_address, sizeof name_address);
    memcpy(data + 8, &capacity, sizeof capacity);
    memcpy(data + 12, name, strlen(name) + 1);
    hos_guest_copy(frame, data, sizeof data);

    uint64_t args[] = {pouch, frame, equip ? 3 : 0, 0, 0};
    if (!game_call(ctx, equip ? 0x80a9acd0 : 0x833c6a40, frame, 5, args, NULL)) return 0;
    if (equip) {
        args[2] = 1;
        if (!game_call(ctx, 0x833cc230, frame, 5, args, NULL)) return 0;
    }
    /* The game finishes its equipment update on a later frame. The mod
       checks EquipWeapon after receiving this acknowledgement. */
    return 1;
}

static int sword_name_allowed(const char *name) {
    return !strcmp(name, "Weapon_Sword_Kokiri") || !strcmp(name, "Weapon_Sword_Master") ||
           !strcmp(name, "Weapon_Sword_Biggoron") || !strcmp(name, "Weapon_Sword_Giant") ||
           !strcmp(name, "-");
}

static void ootccr_sword_frame(void) {
    static int initialized;
    static const wchar_t *path;
    if (!initialized) {
        initialized = 1;
        path = _wgetenv(L"OOTCCR_SWORD_REQUEST");
        if (path && *path) hos_log("OOTCCR_SWORD_READY 1");
    }
    if (!path || !*path) return;
    static unsigned frames;
    if (frames++ % 4) return;
    FILE *file = _wfopen(path, L"rb");
    if (!file) return;
    unsigned long long id, expires;
    int age;
    char before[64], target[64];
    int read = fscanf(file, "%llu %llu %d %63s %63s", &id, &expires, &age, before, target);
    fclose(file);
    if (read != 5 || _wremove(path) != 0) return;
    FILETIME now;
    GetSystemTimeAsFileTime(&now);
    uint64_t unix_ms = (((uint64_t)now.dwHighDateTime << 32) | now.dwLowDateTime) / 10000 -
                       11644473600000ULL;
    int applied = expires > unix_ms && (age == 0 || age == 1) &&
        sword_name_allowed(before) && sword_name_allowed(target) &&
        sword_assign(hos_ctx(), age, *before == '-' ? "" : before, *target == '-' ? "" : target);
    hos_log("OOTCCR_SWORD_RESULT %llu %d", id, applied);
}
