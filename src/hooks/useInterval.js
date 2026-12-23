//Filename: useInterval.js
//Author: Kyle McColgan
//Date: 22 December 2026
//Description: This file contains an abstract shared interval hook for the OBS HUD project.

import { useEffect, useRef } from 'react';

export function useInterval(callback, delay)
{
    const callbackRef = useRef(callback);

    useEffect(() =>
    {
        callbackRef.current = callback;
    }, [callback]);

    useEffect(() =>
    {
        if (delay == null)
        {
            return;
        }

        const tick = () =>
        {
            callbackRef.current();
        };

        const intervalId = setInterval(tick, delay);

        return () => clearInterval(intervalId);
    }, [delay]);
}
