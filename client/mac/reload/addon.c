// The Node side of reload.swift: { reload() }. Node's C interface is stable, so the few parts used are declared here instead of needing its headers.
#include <stddef.h>
typedef struct napi_env__ *napi_env; typedef struct napi_value__ *napi_value; typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
extern int napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
extern int napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern void lh_reload_widgets(void);

static napi_value reload(napi_env env, napi_callback_info info) { lh_reload_widgets(); return NULL; }
__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value f; if (napi_create_function(env, "reload", (size_t)-1, reload, NULL, &f) == 0) napi_set_named_property(env, exports, "reload", f); return exports;
}
