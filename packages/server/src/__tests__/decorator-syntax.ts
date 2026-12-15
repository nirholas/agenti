// Type-checked with the package, not run: proves `@paid()` is a valid standard
// decorator on a method with its own argument types.
import { z } from 'zod'
import { paid } from '../index.js'

export class DecoratedApi {
  private readonly unit = 'C'

  @paid({ amount: '10000', input: z.object({ city: z.string() }) })
  async forecast({ city }: { city: string }): Promise<string> {
    return `${city}: 4 ${this.unit}`
  }
}
