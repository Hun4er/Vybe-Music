import { useEffect, useState, useCallback } from 'react';
import { apiMessage } from '../../services/api.js';
export function useResource(loader) {
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => {
        if (active) setState({ data: null, loading: true, error: '' });
        return loader();
      })
      .then((data) => {
        if (active) setState({ data, loading: false, error: '' });
      })
      .catch((error) => {
        if (active)
          setState({ data: null, loading: false, error: apiMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [loader, revision]);
  return { ...state, reload };
}
