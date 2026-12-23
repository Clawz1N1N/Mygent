#include <stdint.h>
// Explicitly requested numeric summaries only. No screen data crosses this boundary.
int32_t mygent_wda_result(uint64_t token, uint32_t total, uint32_t done, uint32_t failed, uint64_t elapsed, uint32_t guest, uint32_t changed);

// The main thread receives a retained UIView. Swift takes ownership once.
void * _Nullable mygent_create_view(void);
