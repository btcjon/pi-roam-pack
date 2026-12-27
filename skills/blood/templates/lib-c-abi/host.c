#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "stats_lib.h"

int main(void) {
    int64_t nums[4] = { -4, 10, 6, 8 };
    stats_lib_Summary s = stats_lib_summarize(nums, 4);
    assert(blood_last_trap_code() == 0);
    assert(s.count == 4);
    assert(s.sum == 20);
    assert(s.min == -4);
    assert(s.max == 10);

    const char *in = "blood 0.0.24";
    char out[16] = {0};
    uint64_t need = stats_lib_uppercase_ascii((const uint8_t *)in, strlen(in), (uint8_t *)out, sizeof(out));
    assert(blood_last_trap_code() == 0);
    assert(need == strlen(in));
    assert(strcmp(out, "BLOOD 0.0.24") == 0);

    printf("c-host ok: count=%llu sum=%lld out=%s\n",
        (unsigned long long)s.count, (long long)s.sum, out);
    return 0;
}
