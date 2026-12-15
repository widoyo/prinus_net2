<svelte:head>
	<title>prinus.net — Telemetri Hidrologi</title>
	<meta name="description" content="Sistem Telemetri Hidrologi prinus.net" />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=Nunito:wght@300;400&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<main
	style="font-family: 'Nunito', ui-rounded, sans-serif;"
	class="relative flex min-h-screen w-full flex-col items-center justify-center overflow-hidden bg-slate-950 px-6 text-center text-white"
>
	<!-- Aksen cahaya merah menyala halus di latar belakang -->
	<div
		aria-hidden="true"
		class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,62,0,0.14),transparent_60%)]"
	></div>

	<div class="relative z-10 max-w-2xl">
		<h1 class="text-5xl font-light tracking-tight sm:text-7xl">
			<span class="text-[#FF3E00]">prinus</span><span class="text-slate-300">.net</span>
		</h1>
		<p class="mt-4 text-base font-light tracking-[0.25em] text-slate-400 uppercase sm:text-xl">
			telemetri hidrologi
		</p>
	</div>
</main>