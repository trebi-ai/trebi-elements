import { Camera, Heart } from "lucide-react";
import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const data = [
	{ month: "Jan", deals: 4 },
	{ month: "Feb", deals: 9 },
	{ month: "Mar", deals: 6 },
	{ month: "Apr", deals: 12 },
];

export default function App() {
	const [count, setCount] = useState(0);
	useEffect(() => setCount((n) => n + 1), []);

	return (
		<div className="p-4 max-w-xl mx-auto space-y-4" data-probe="outer">
			<h1 className="text-2xl font-bold flex items-center gap-2">
				<Camera className="w-6 h-6" /> Pipeline <Heart className="w-4 h-4 text-red-500" />
			</h1>
			<div className="bg-red-500 text-white p-4 rounded-lg" data-probe="tailwind">
				count: {count}
			</div>
			<Card>
				<CardHeader>
					<CardTitle>Deals</CardTitle>
				</CardHeader>
				<CardContent>
					<LineChart width={400} height={200} data={data}>
						<CartesianGrid strokeDasharray="3 3" />
						<XAxis dataKey="month" />
						<YAxis />
						<Line type="monotone" dataKey="deals" stroke="#8884d8" isAnimationActive={false} />
					</LineChart>
				</CardContent>
			</Card>
			<Button data-probe="button" onClick={() => setCount(count + 1)}>
				Add <Badge variant="secondary">new</Badge>
			</Button>
			<Tabs defaultValue="a">
				<TabsList>
					<TabsTrigger value="a">First</TabsTrigger>
					<TabsTrigger value="b">Second</TabsTrigger>
				</TabsList>
				<TabsContent value="a">Tab one</TabsContent>
			</Tabs>
			<Dialog defaultOpen>
				<DialogContent>
					<DialogTitle>Dialog title</DialogTitle>
				</DialogContent>
			</Dialog>
			<span data-ready />
		</div>
	);
}
