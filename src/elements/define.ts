/** Registers an element once. A page that loads two builds keeps the first. */
export function define(name: string, ctor: CustomElementConstructor): void {
	if (!customElements.get(name)) customElements.define(name, ctor);
}
