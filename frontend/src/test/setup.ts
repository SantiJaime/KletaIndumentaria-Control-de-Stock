import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Sin `globals: true`, Testing Library no desmonta automáticamente entre tests.
afterEach(cleanup)
