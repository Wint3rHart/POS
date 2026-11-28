import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

/** Mutation with consistent toasts + cache invalidation. `invalidate` is an array of query-key prefixes. */
export function useMutate(fn, { success, invalidate = [], onSuccess } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data, vars) => {
      if (success) toast.success(typeof success === 'function' ? success(data) : success);
      invalidate.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onSuccess?.(data, vars);
    },
    onError: (e) => toast.error(e.full || e.message),
  });
}
