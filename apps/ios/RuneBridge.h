#include <stdint.h>
// Explicitly requested numeric summaries only. No screen data crosses this boundary.
// outcome: 0 passed, 1 failed at done, 2 interrupted after done confirmed steps.
int32_t mygent_wda_result_v2(uint64_t token, uint32_t total, uint32_t done, uint32_t outcome, uint64_t elapsed, uint32_t guest, uint32_t changed, uint32_t slowest, uint32_t peak);

// The main thread receives a retained UIView. Swift takes ownership once.
void * _Nullable mygent_create_view(void);
